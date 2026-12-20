import uuid
from decimal import Decimal
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query, Response, UploadFile
from sqlalchemy import select, update

from ..audit import audit
from ..deps import ANY, MANAGER, Ctx
from ..errors import BusinessError, not_found
from ..models import (
    Boleto,
    BoletoStatus,
    Customer,
    CustomerOrder,
    CustomerOrderItem,
    OrderStatus,
    PaymentMethod,
    Product,
    Role,
    Sale,
    Store,
    User,
)
from ..schemas import (
    BoletoOut,
    BoletoStatusIn,
    BoletoUpdateIn,
    OrderIn,
    OrderItemOut,
    OrderOut,
    OrderToSaleIn,
    PaymentIn,
    SaleIn,
    SaleItemIn,
    SaleOut,
)
from ..services import boletos as boleto_svc
from ..services import sales as sales_svc
from ..services.money import money, qty
from ..services.stock import effective_price
from ..services.timeutil import store_today
from .operations import readable_sale, sale_out

router = APIRouter(tags=["pedidos e boletos"])


# ------------------------------------------------------------------ pedidos do cliente
def _subtotal(o: CustomerOrder) -> Decimal:
    return money(sum((money(i.quantity * i.unit_price) for i in o.items), Decimal("0")))


def order_out(ctx: Ctx, o: CustomerOrder) -> OrderOut:
    db = ctx.db
    customer, user = db.get(Customer, o.customer_id), db.get(User, o.user_id)
    sale = db.get(Sale, o.sale_id) if o.sale_id else None
    subtotal = _subtotal(o)
    return OrderOut(
        id=o.id, number=o.number, status=o.status.value, customer_id=o.customer_id,
        customer_name=customer.name if customer else None, user_name=user.name if user else None,
        sale_id=o.sale_id, sale_number=sale.number if sale else None,
        subtotal=subtotal, discount=o.discount, total=money(subtotal - o.discount),
        boleto_plan=o.boleto_plan, note=o.note, created_at=o.created_at,
        items=[OrderItemOut(product_id=i.product_id, name=i.name, quantity=i.quantity, unit_price=i.unit_price,
                            total=money(i.quantity * i.unit_price)) for i in o.items],
    )


def _fill(ctx: Ctx, o: CustomerOrder, data: OrderIn) -> None:
    customer = ctx.db.get(Customer, data.customer_id)
    if not customer or customer.store_id != ctx.store_id:
        raise not_found("Cliente")
    ids = {i.product_id for i in data.items}
    products = {p.id: p for p in ctx.db.scalars(
        select(Product).where(Product.store_id == ctx.store_id, Product.id.in_(ids)))}
    if ids - products.keys():
        raise not_found("Produto")
    today = store_today(ctx.store.timezone)
    items = []
    for line in data.items:
        p, q = products[line.product_id], qty(line.quantity)
        if not p.active:
            raise BusinessError(f"{p.name} está inativo")
        if p.measure == "un" and q != q.to_integral_value():
            raise BusinessError(f"{p.name} é vendido por unidade inteira")
        price = money(line.unit_price) if line.unit_price is not None else effective_price(p, today)
        items.append(CustomerOrderItem(product_id=p.id, name=p.name, quantity=q, unit_price=price))
    o.customer_id, o.items, o.discount = customer.id, items, money(data.discount)
    o.boleto_plan, o.note = data.boleto_plan, data.note
    if o.discount > _subtotal(o):
        raise BusinessError("Desconto maior que o subtotal")


def _get_order(ctx: Ctx, oid: uuid.UUID, editing: bool = False) -> CustomerOrder:
    o = ctx.db.get(CustomerOrder, oid, with_for_update=editing)
    if not o or o.store_id != ctx.store_id or (ctx.user.role == Role.operador and o.user_id != ctx.user.id):
        raise not_found("Pedido")
    if editing:
        if o.status != OrderStatus.aberto:
            raise BusinessError(f"Pedido já {o.status.value}", 409)
        if o.unit_id != ctx.unit.id:
            raise BusinessError("Pedido de outra unidade; troque a unidade para alterar", 409)
    return o


@router.get("/orders", response_model=list[OrderOut])
def list_orders(status: OrderStatus | None = None, limit: int = Query(200, le=500), ctx: Ctx = Depends(ANY)):
    stmt = select(CustomerOrder).where(CustomerOrder.store_id == ctx.store_id, CustomerOrder.unit_id == ctx.unit.id)
    if ctx.user.role == Role.operador:
        stmt = stmt.where(CustomerOrder.user_id == ctx.user.id)
    if status:
        stmt = stmt.where(CustomerOrder.status == status)
    return [order_out(ctx, o) for o in ctx.db.scalars(stmt.order_by(CustomerOrder.number.desc()).limit(limit))]


@router.post("/orders", response_model=OrderOut, status_code=201)
def create_order(data: OrderIn, ctx: Ctx = Depends(ANY)):
    o = CustomerOrder(store_id=ctx.store_id, unit_id=ctx.unit.id, user_id=ctx.user.id)
    _fill(ctx, o, data)
    o.number = ctx.db.scalar(
        update(Store).where(Store.id == ctx.store_id).values(order_seq=Store.order_seq + 1).returning(Store.order_seq)
    )
    ctx.db.add(o)
    ctx.db.commit()
    return order_out(ctx, o)


@router.put("/orders/{oid}", response_model=OrderOut)
def update_order(oid: uuid.UUID, data: OrderIn, ctx: Ctx = Depends(ANY)):
    o = _get_order(ctx, oid, editing=True)
    _fill(ctx, o, data)
    ctx.db.commit()
    return order_out(ctx, o)


@router.post("/orders/{oid}/cancel", response_model=OrderOut)
def cancel_order(oid: uuid.UUID, ctx: Ctx = Depends(ANY)):
    o = _get_order(ctx, oid, editing=True)
    o.status = OrderStatus.cancelado
    audit(ctx, "cancelar_pedido", "order", o.id, numero=o.number)
    ctx.db.commit()
    return order_out(ctx, o)


@router.post("/orders/{oid}/sale", response_model=SaleOut, status_code=201)
def order_to_sale(oid: uuid.UUID, data: OrderToSaleIn, ctx: Ctx = Depends(ANY)):
    """Gera a venda com os preços combinados no pedido. Baixa estoque e entra no caixa aberto do usuário."""
    o = _get_order(ctx, oid, editing=True)  # a trava impede gerar duas vendas do mesmo pedido
    total = money(_subtotal(o) - o.discount)
    payments = data.payments
    if payments is None:
        if total <= 0:
            raise BusinessError("Pedido sem valor a cobrar")
        payments = [PaymentIn(method=PaymentMethod.boleto, amount=total)]
    sale = sales_svc.create_sale(ctx, SaleIn(
        customer_id=o.customer_id, discount=o.discount, payments=payments,
        boleto_plan=data.boleto_plan or o.boleto_plan,
        items=[SaleItemIn(product_id=i.product_id, quantity=i.quantity, unit_price=i.unit_price) for i in o.items],
    ))
    o.status, o.sale_id = OrderStatus.faturado, sale.id
    audit(ctx, "faturar_pedido", "order", o.id, numero=o.number, venda=sale.number)
    ctx.db.commit()
    return sale_out(ctx, sale)


# ------------------------------------------------------------------ boletos
def _out(ctx: Ctx, b: Boleto) -> BoletoOut:
    return boleto_svc.to_out(b, b.sale, ctx.db.get(Customer, b.customer_id), ctx.store.timezone)


def _get_boleto(ctx: Ctx, bid: uuid.UUID, lock: bool = False) -> Boleto:
    b = ctx.db.get(Boleto, bid)
    if not b or b.store_id != ctx.store_id:
        raise not_found("Boleto")
    readable_sale(ctx, b.sale_id)  # operador só vê boletos das próprias vendas
    if lock:
        ctx.db.refresh(b, with_for_update=True)
    return b


@router.get("/boletos", response_model=list[BoletoOut])
def list_boletos(status: BoletoStatus | None = None, limit: int = Query(500, le=1000), ctx: Ctx = Depends(ANY)):
    stmt = select(Boleto).join(Sale).where(Boleto.store_id == ctx.store_id, Sale.unit_id == ctx.unit.id)
    if ctx.user.role == Role.operador:
        stmt = stmt.where(Sale.user_id == ctx.user.id)
    if status:
        stmt = stmt.where(Boleto.status == status)
    return [_out(ctx, b) for b in ctx.db.scalars(stmt.order_by(Boleto.due_date, Boleto.installment).limit(limit))]


@router.put("/boletos/{bid}", response_model=BoletoOut)
def update_boleto(bid: uuid.UUID, data: BoletoUpdateIn, ctx: Ctx = Depends(ANY)):
    b = _get_boleto(ctx, bid, lock=True)
    if b.status == BoletoStatus.cancelado:
        raise BusinessError("Boleto cancelado", 409)
    b.digitable_line = data.digitable_line
    ctx.db.commit()
    return _out(ctx, b)


@router.post("/boletos/{bid}/status", response_model=BoletoOut)
def set_boleto_status(bid: uuid.UUID, data: BoletoStatusIn, ctx: Ctx = Depends(MANAGER)):
    b = _get_boleto(ctx, bid, lock=True)
    boleto_svc.set_paid(b, data.paid, ctx.user.id)
    audit(ctx, "baixar_boleto" if data.paid else "reabrir_boleto", "boleto", b.id,
          venda=b.sale.number, parcela=b.installment, valor=str(b.amount))
    ctx.db.commit()
    return _out(ctx, b)


@router.post("/boletos/{bid}/file", response_model=BoletoOut)
def attach_boleto_file(bid: uuid.UUID, file: UploadFile, ctx: Ctx = Depends(ANY)):
    b = _get_boleto(ctx, bid, lock=True)
    boleto_svc.attach(b, file.filename, file.file.read(boleto_svc.MAX_FILE + 1))
    audit(ctx, "anexar_boleto", "boleto", b.id, venda=b.sale.number, parcela=b.installment, arquivo=b.file_name)
    ctx.db.commit()
    return _out(ctx, b)


@router.get("/boletos/{bid}/file", response_class=Response)
def download_boleto_file(bid: uuid.UUID, ctx: Ctx = Depends(ANY)):
    b = _get_boleto(ctx, bid)
    if not b.file_data:
        raise not_found("Arquivo")
    return Response(b.file_data, media_type=b.file_type,
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(b.file_name)}"})


@router.delete("/boletos/{bid}/file", response_model=BoletoOut)
def remove_boleto_file(bid: uuid.UUID, ctx: Ctx = Depends(ANY)):
    b = _get_boleto(ctx, bid, lock=True)
    b.file_name = b.file_type = b.file_data = None
    audit(ctx, "remover_anexo_boleto", "boleto", b.id, venda=b.sale.number, parcela=b.installment)
    ctx.db.commit()
    return _out(ctx, b)
