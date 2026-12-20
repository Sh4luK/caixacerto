import uuid
from datetime import UTC, date, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select

from ..audit import audit
from ..deps import ANY, MANAGER, Ctx
from ..errors import BusinessError, not_found
from ..models import (
    CashMovementKind,
    CashSession,
    Customer,
    MovementKind,
    Product,
    PurchaseItem,
    PurchaseOrder,
    PurchaseStatus,
    Role,
    Sale,
    SaleStatus,
    StockMovement,
    Supplier,
    Transfer,
    TransferItem,
    Unit,
    User,
)
from ..schemas import (
    CancelIn,
    CashCloseIn,
    CashMoveIn,
    CashOpenIn,
    PurchaseIn,
    SaleIn,
    SaleOut,
    StockAdjustIn,
    StockMovementOut,
    TransferIn,
)
from ..services import boletos as boleto_svc
from ..services import cash as cash_svc
from ..services import sale_pdf
from ..services import sales as sales_svc
from ..services.money import money
from ..services.stock import apply_movement, lock_stock
from ..services.timeutil import local_date

router = APIRouter(tags=["operação"])


# ------------------------------------------------------------------ estoque
@router.post("/stock/adjust", response_model=StockMovementOut)
def adjust_stock(data: StockAdjustIn, ctx: Ctx = Depends(MANAGER)):
    p = ctx.db.get(Product, data.product_id)
    if not p or p.store_id != ctx.store_id:
        raise not_found("Produto")
    st = lock_stock(ctx.db, ctx.store_id, ctx.unit.id, [p.id])[p.id]
    kind = MovementKind(data.kind)
    if kind == MovementKind.ajuste:
        delta = data.quantity - st.quantity  # inventário: quantidade informada é o saldo contado
    elif kind == MovementKind.entrada:
        delta = data.quantity
    else:
        delta = -data.quantity
    if delta == 0 and kind != MovementKind.ajuste:
        raise BusinessError("Quantidade deve ser maior que zero")
    if kind == MovementKind.entrada and data.unit_cost is not None and data.unit_cost > 0:
        # custo médio ponderado
        base = max(st.quantity, Decimal("0"))
        total_qty = base + delta
        if total_qty > 0:
            p.cost = money((base * p.cost + delta * data.unit_cost) / total_qty)
    mv = apply_movement(ctx.db, st, delta, kind, user_id=ctx.user.id, allow_negative=False,
                        product_name=p.name, note=data.note, unit_cost=data.unit_cost or p.cost)
    ctx.db.commit()
    out = StockMovementOut.model_validate(mv)
    out.product_name = p.name
    return out


@router.get("/stock/movements", response_model=list[StockMovementOut])
def movements(product_id: uuid.UUID | None = None, limit: int = Query(200, le=1000), ctx: Ctx = Depends(MANAGER)):
    stmt = (
        select(StockMovement, Product.name, User.name)
        .join(Product, Product.id == StockMovement.product_id)
        .outerjoin(User, User.id == StockMovement.user_id)
        .where(StockMovement.unit_id == ctx.unit.id)
    )
    if product_id:
        stmt = stmt.where(StockMovement.product_id == product_id)
    out = []
    for mv, pname, uname in ctx.db.execute(stmt.order_by(StockMovement.created_at.desc()).limit(limit)):
        o = StockMovementOut.model_validate(mv)
        o.product_name, o.user_name = pname, uname
        out.append(o)
    return out


@router.post("/transfers", status_code=201)
def create_transfer(data: TransferIn, ctx: Ctx = Depends(MANAGER)):
    if data.from_unit_id == data.to_unit_id:
        raise BusinessError("Origem e destino devem ser diferentes")
    units = {u.id: u for u in ctx.db.scalars(select(Unit).where(Unit.id.in_([data.from_unit_id, data.to_unit_id])))}
    if len(units) != 2 or any(u.store_id != ctx.store_id or not u.active for u in units.values()):
        raise not_found("Unidade")
    pids = [i.product_id for i in data.items]
    products = {p.id: p for p in ctx.db.scalars(select(Product).where(Product.id.in_(pids), Product.store_id == ctx.store_id))}
    if len(products) != len(set(pids)):
        raise not_found("Produto")
    # trava sempre na mesma ordem (origem/destino por id) para evitar deadlock entre transferências opostas
    first, second = sorted([data.from_unit_id, data.to_unit_id], key=str)
    locks = {first: lock_stock(ctx.db, ctx.store_id, first, pids), second: lock_stock(ctx.db, ctx.store_id, second, pids)}
    t = Transfer(store_id=ctx.store_id, from_unit_id=data.from_unit_id, to_unit_id=data.to_unit_id, user_id=ctx.user.id, note=data.note)
    ctx.db.add(t)
    ctx.db.flush()
    ref = f"transferência {str(t.id)[:8]}"
    for item in data.items:
        p = products[item.product_id]
        apply_movement(ctx.db, locks[data.from_unit_id][p.id], -item.quantity, MovementKind.transferencia_saida,
                       user_id=ctx.user.id, allow_negative=False, product_name=p.name, reference=ref, unit_cost=p.cost)
        apply_movement(ctx.db, locks[data.to_unit_id][p.id], item.quantity, MovementKind.transferencia_entrada,
                       user_id=ctx.user.id, allow_negative=False, product_name=p.name, reference=ref, unit_cost=p.cost)
        t.items.append(TransferItem(product_id=p.id, quantity=item.quantity))
    audit(ctx, "transferir_estoque", "transfer", t.id, itens=len(data.items))
    ctx.db.commit()
    return {"id": str(t.id)}


@router.get("/transfers")
def list_transfers(ctx: Ctx = Depends(MANAGER)):
    units = {u.id: u.name for u in ctx.db.scalars(select(Unit).where(Unit.store_id == ctx.store_id))}
    names = {p.id: p.name for p in ctx.db.scalars(select(Product).where(Product.store_id == ctx.store_id))}
    return [
        {"id": str(t.id), "from": units.get(t.from_unit_id), "to": units.get(t.to_unit_id), "note": t.note, "created_at": t.created_at,
         "items": [{"product": names.get(i.product_id), "quantity": i.quantity} for i in t.items]}
        for t in ctx.db.scalars(select(Transfer).where(Transfer.store_id == ctx.store_id).order_by(Transfer.created_at.desc()).limit(100))
    ]


# ------------------------------------------------------------------ vendas
def sale_out(ctx: Ctx, s: Sale) -> SaleOut:
    o = SaleOut.model_validate(s)
    u = ctx.db.get(User, s.user_id)
    o.user_name = u.name if u else None
    c = ctx.db.get(Customer, s.customer_id) if s.customer_id else None
    if c:
        o.customer_name = c.name
        o.boletos = [boleto_svc.to_out(b, s, c, ctx.store.timezone) for b in s.boletos]
    return o


@router.post("/sales", response_model=SaleOut, status_code=201)
def create_sale(data: SaleIn, ctx: Ctx = Depends(ANY)):
    sale = sales_svc.create_sale(ctx, data)
    ctx.db.commit()
    return sale_out(ctx, sale)


@router.get("/sales", response_model=list[SaleOut])
def list_sales(
    start: date | None = None, end: date | None = None, status_: SaleStatus | None = Query(None, alias="status"),
    number: int | None = None, limit: int = Query(100, le=500), offset: int = 0, ctx: Ctx = Depends(ANY),
):
    stmt = select(Sale).where(Sale.store_id == ctx.store_id, Sale.unit_id == ctx.unit.id)
    if ctx.user.role == Role.operador:
        stmt = stmt.where(Sale.user_id == ctx.user.id)
    tz = ctx.store.timezone
    if start:
        stmt = stmt.where(local_date(Sale.created_at, tz) >= start)
    if end:
        stmt = stmt.where(local_date(Sale.created_at, tz) <= end)
    if status_:
        stmt = stmt.where(Sale.status == status_)
    if number:
        stmt = stmt.where(Sale.number == number)
    return [sale_out(ctx, s) for s in ctx.db.scalars(stmt.order_by(Sale.created_at.desc()).offset(offset).limit(limit))]


def readable_sale(ctx: Ctx, sid: uuid.UUID) -> Sale:
    s = ctx.db.get(Sale, sid)
    if not s or s.store_id != ctx.store_id or (ctx.user.role == Role.operador and s.user_id != ctx.user.id):
        raise not_found("Venda")
    return s


@router.get("/sales/{sid}", response_model=SaleOut)
def get_sale(sid: uuid.UUID, ctx: Ctx = Depends(ANY)):
    return sale_out(ctx, readable_sale(ctx, sid))


@router.get("/sales/{sid}/pdf", response_class=Response)
def get_sale_pdf(sid: uuid.UUID, ctx: Ctx = Depends(ANY)):
    s = readable_sale(ctx, sid)
    return Response(sale_pdf.render(ctx.db, ctx.store, s), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="venda-{s.number}.pdf"'})


@router.post("/sales/{sid}/cancel", response_model=SaleOut)
def cancel_sale(sid: uuid.UUID, data: CancelIn, ctx: Ctx = Depends(ANY)):
    s = ctx.db.get(Sale, sid)
    if not s or s.store_id != ctx.store_id:
        raise not_found("Venda")
    sales_svc.cancel_sale(ctx, s, data.reason)
    audit(ctx, "cancelar_venda", "sale", s.id, numero=s.number, total=str(s.total), motivo=data.reason)
    ctx.db.commit()
    return sale_out(ctx, s)


# ------------------------------------------------------------------ caixa
@router.get("/cash/current")
def cash_current(ctx: Ctx = Depends(ANY)):
    s = cash_svc.open_session_for(ctx.db, ctx.unit.id, ctx.user.id)
    return {"session": cash_svc.session_summary(ctx.db, s) if s else None}


@router.post("/cash/open", status_code=201)
def cash_open(data: CashOpenIn, ctx: Ctx = Depends(ANY)):
    if cash_svc.open_session_for(ctx.db, ctx.unit.id, ctx.user.id):
        raise BusinessError("Você já tem um caixa aberto nesta unidade", 409)
    s = CashSession(store_id=ctx.store_id, unit_id=ctx.unit.id, opened_by=ctx.user.id, opening_amount=money(data.opening_amount))
    ctx.db.add(s)
    ctx.db.commit()
    return cash_svc.session_summary(ctx.db, s)


@router.post("/cash/movements")
def cash_move(data: CashMoveIn, ctx: Ctx = Depends(ANY)):
    s = cash_svc.require_open_session(ctx.db, ctx.unit.id, ctx.user.id)
    cash_svc.add_movement(ctx.db, s, CashMovementKind(data.kind), data.amount, ctx.user.id, note=data.note)
    audit(ctx, data.kind, "cash_session", s.id, valor=str(data.amount))
    ctx.db.commit()
    return cash_svc.session_summary(ctx.db, s)


@router.post("/cash/close")
def cash_close(data: CashCloseIn, ctx: Ctx = Depends(ANY)):
    s = cash_svc.require_open_session(ctx.db, ctx.unit.id, ctx.user.id)
    res = cash_svc.close_session(ctx.db, s, data.counted_amount, ctx.user.id, data.note)
    audit(ctx, "fechar_caixa", "cash_session", s.id, diferenca=str(res["difference"]))
    ctx.db.commit()
    return res


@router.get("/cash/sessions")
def cash_sessions(limit: int = Query(50, le=200), ctx: Ctx = Depends(ANY)):
    stmt = select(CashSession).where(CashSession.unit_id == ctx.unit.id)
    if ctx.user.role == Role.operador:
        stmt = stmt.where(CashSession.opened_by == ctx.user.id)
    names = {u.id: u.name for u in ctx.db.scalars(select(User).where(User.store_id == ctx.store_id))}
    out = []
    for s in ctx.db.scalars(stmt.order_by(CashSession.opened_at.desc()).limit(limit)):
        d = cash_svc.session_summary(ctx.db, s)
        d["operator"] = names.get(s.opened_by)
        out.append(d)
    return out


# ------------------------------------------------------------------ compras
def purchase_out(ctx: Ctx, o: PurchaseOrder) -> dict:
    sup = ctx.db.get(Supplier, o.supplier_id) if o.supplier_id else None
    names = {p.id: p.name for p in ctx.db.scalars(select(Product).where(Product.id.in_([i.product_id for i in o.items])))}
    return {
        "id": str(o.id), "status": o.status.value, "source": o.source, "note": o.note,
        "supplier_id": str(o.supplier_id) if o.supplier_id else None, "supplier_name": sup.name if sup else None,
        "supplier_phone": sup.phone if sup else None,
        "created_at": o.created_at, "received_at": o.received_at,
        "total": money(sum((i.quantity * i.unit_cost for i in o.items), Decimal("0"))),
        "items": [{"product_id": str(i.product_id), "name": names.get(i.product_id), "quantity": i.quantity, "unit_cost": i.unit_cost} for i in o.items],
    }


def create_purchase_order(ctx: Ctx, data: PurchaseIn, source: str = "manual") -> PurchaseOrder:
    if data.supplier_id:
        s = ctx.db.get(Supplier, data.supplier_id)
        if not s or s.store_id != ctx.store_id:
            raise not_found("Fornecedor")
    pids = {i.product_id for i in data.items}
    found = set(ctx.db.scalars(select(Product.id).where(Product.id.in_(pids), Product.store_id == ctx.store_id)))
    if found != pids:
        raise not_found("Produto")
    o = PurchaseOrder(store_id=ctx.store_id, unit_id=ctx.unit.id, supplier_id=data.supplier_id, user_id=ctx.user.id,
                      source=source, note=data.note,
                      items=[PurchaseItem(product_id=i.product_id, quantity=i.quantity, unit_cost=money(i.unit_cost)) for i in data.items])
    ctx.db.add(o)
    ctx.db.flush()
    return o


@router.get("/purchases")
def list_purchases(ctx: Ctx = Depends(MANAGER)):
    rows = ctx.db.scalars(select(PurchaseOrder).where(PurchaseOrder.store_id == ctx.store_id, PurchaseOrder.unit_id == ctx.unit.id)
                          .order_by(PurchaseOrder.created_at.desc()).limit(100))
    return [purchase_out(ctx, o) for o in rows]


@router.post("/purchases", status_code=201)
def create_purchase(data: PurchaseIn, ctx: Ctx = Depends(MANAGER)):
    o = create_purchase_order(ctx, data)
    ctx.db.commit()
    return purchase_out(ctx, o)


def _get_po(ctx: Ctx, oid: uuid.UUID) -> PurchaseOrder:
    o = ctx.db.get(PurchaseOrder, oid, with_for_update=True)
    if not o or o.store_id != ctx.store_id:
        raise not_found("Pedido")
    return o


@router.post("/purchases/{oid}/send")
def send_purchase(oid: uuid.UUID, ctx: Ctx = Depends(MANAGER)):
    o = _get_po(ctx, oid)
    if o.status != PurchaseStatus.rascunho:
        raise BusinessError("Só rascunhos podem ser marcados como enviados", 409)
    o.status = PurchaseStatus.enviado
    ctx.db.commit()
    return purchase_out(ctx, o)


@router.post("/purchases/{oid}/receive")
def receive_purchase(oid: uuid.UUID, ctx: Ctx = Depends(MANAGER)):
    """Recebimento: entra no estoque da unidade do pedido e atualiza custo médio ponderado."""
    o = _get_po(ctx, oid)
    if o.status not in (PurchaseStatus.rascunho, PurchaseStatus.enviado):
        raise BusinessError("Pedido já recebido ou cancelado", 409)
    pids = [i.product_id for i in o.items]
    products = {p.id: p for p in ctx.db.scalars(select(Product).where(Product.id.in_(pids)).with_for_update(of=Product))}
    stocks = lock_stock(ctx.db, ctx.store_id, o.unit_id, pids)
    for i in o.items:
        p, st = products[i.product_id], stocks[i.product_id]
        base = max(st.quantity, Decimal("0"))
        if base + i.quantity > 0:
            p.cost = money((base * p.cost + i.quantity * i.unit_cost) / (base + i.quantity))
        apply_movement(ctx.db, st, i.quantity, MovementKind.compra, user_id=ctx.user.id, allow_negative=True,
                       product_name=p.name, reference=f"pedido {str(o.id)[:8]}", unit_cost=i.unit_cost)
    o.status = PurchaseStatus.recebido
    o.received_at = datetime.now(UTC)
    audit(ctx, "receber_compra", "purchase", o.id)
    ctx.db.commit()
    return purchase_out(ctx, o)


@router.post("/purchases/{oid}/cancel")
def cancel_purchase(oid: uuid.UUID, ctx: Ctx = Depends(MANAGER)):
    o = _get_po(ctx, oid)
    if o.status == PurchaseStatus.recebido:
        raise HTTPException(status.HTTP_409_CONFLICT, "Pedido recebido não pode ser cancelado; faça ajuste de estoque")
    o.status = PurchaseStatus.cancelado
    ctx.db.commit()
    return purchase_out(ctx, o)
