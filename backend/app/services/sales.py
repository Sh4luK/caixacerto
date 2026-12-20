from datetime import UTC, datetime, timedelta
from decimal import Decimal

from fastapi import HTTPException, status
from sqlalchemy import select, update

from ..deps import Ctx
from ..errors import BusinessError
from ..models import (
    CashMovementKind,
    Credit,
    CreditStatus,
    Customer,
    CustomerOrder,
    MovementKind,
    OrderStatus,
    PaymentMethod,
    Product,
    Role,
    Sale,
    SaleItem,
    SalePayment,
    SaleStatus,
    Store,
)
from ..schemas import SaleIn
from . import boletos as boleto_svc
from . import cash as cash_svc
from . import credit as credit_svc
from .money import money, qty
from .stock import apply_movement, effective_price, lock_stock
from .timeutil import store_today

OPERATOR_MAX_DISCOUNT = Decimal("0.10")  # operador concede até 10% sobre o preço de tabela
FIADO_DAYS = 30


def create_sale(ctx: Ctx, data: SaleIn) -> Sale:
    db = ctx.db
    if data.client_ref:
        existing = db.scalars(
            select(Sale).where(Sale.store_id == ctx.store_id, Sale.client_ref == data.client_ref)
        ).first()
        if existing:
            return existing  # repetição idempotente: não duplica venda

    session = cash_svc.require_open_session(db, ctx.unit.id, ctx.user.id)

    product_ids = [i.product_id for i in data.items]
    products = {
        p.id: p
        for p in db.scalars(
            select(Product).where(Product.store_id == ctx.store_id, Product.id.in_(product_ids))
        )
    }
    missing = set(product_ids) - products.keys()
    if missing:
        raise BusinessError("Produto não encontrado")

    stocks = lock_stock(db, ctx.store_id, ctx.unit.id, product_ids)

    today = store_today(ctx.store.timezone)
    items: list[SaleItem] = []
    subtotal = list_subtotal = cost_total = Decimal("0")
    for line in data.items:
        p = products[line.product_id]
        if not p.active:
            raise BusinessError(f"{p.name} está inativo")
        q = qty(line.quantity)
        if p.measure == "un" and q != q.to_integral_value():
            raise BusinessError(f"{p.name} é vendido por unidade inteira")
        list_price = effective_price(p, today)
        unit_price = money(line.unit_price) if line.unit_price is not None else list_price
        line_total = money(q * unit_price)
        items.append(
            SaleItem(
                product_id=p.id, name=p.name, quantity=q, list_price=list_price,
                unit_price=unit_price, unit_cost=p.cost, total=line_total,
            )
        )
        subtotal += line_total
        list_subtotal += money(q * list_price)
        cost_total += money(q * p.cost)

    discount = money(data.discount)
    if discount > subtotal:
        raise BusinessError("Desconto maior que o subtotal")
    total = money(subtotal - discount)

    if ctx.user.role == Role.operador and list_subtotal > 0:
        given = list_subtotal - total
        if given > money(list_subtotal * OPERATOR_MAX_DISCOUNT):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                "Desconto acima de 10% exige gerente ou administrador",
            )

    # pagamentos
    paid = money(sum((p.amount for p in data.payments), Decimal("0")))
    cash_paid = money(sum((p.amount for p in data.payments if p.method == PaymentMethod.dinheiro), Decimal("0")))
    if paid < total:
        raise BusinessError(f"Pagamento insuficiente: total R$ {total}, pago R$ {paid}")
    change = money(paid - total)
    if change > cash_paid:
        raise BusinessError("Troco só é permitido sobre pagamento em dinheiro")

    fiado_amount = money(sum((p.amount for p in data.payments if p.method == PaymentMethod.fiado), Decimal("0")))
    boleto_amount = money(sum((p.amount for p in data.payments if p.method == PaymentMethod.boleto), Decimal("0")))
    customer = None
    if data.customer_id:
        customer = db.get(Customer, data.customer_id)
        if not customer or customer.store_id != ctx.store_id:
            raise BusinessError("Cliente não encontrado")
    if fiado_amount > 0:
        if not customer:
            raise BusinessError("Venda fiado exige cliente")
        db.execute(select(Customer.id).where(Customer.id == customer.id).with_for_update())
        credit_svc.check_limit(db, customer, fiado_amount)

    if boleto_amount > 0:
        if not customer:
            raise BusinessError("Venda em boleto exige cliente")
        if not data.boleto_plan:
            raise BusinessError("Escolha os prazos do boleto")

    number = db.scalar(
        update(Store).where(Store.id == ctx.store_id).values(sale_seq=Store.sale_seq + 1).returning(Store.sale_seq)
    )

    sale = Sale(
        store_id=ctx.store_id, unit_id=ctx.unit.id, user_id=ctx.user.id,
        customer_id=customer.id if customer else None, cash_session_id=session.id,
        number=number, client_ref=data.client_ref, subtotal=money(subtotal),
        list_subtotal=money(list_subtotal), discount=discount, total=total,
        cost_total=money(cost_total), change_given=change, items=items,
        boleto_plan=data.boleto_plan if boleto_amount > 0 else None,
    )
    # dinheiro é gravado líquido do troco
    remaining_change = change
    for p in data.payments:
        amount = money(p.amount)
        if p.method == PaymentMethod.dinheiro and remaining_change > 0:
            dec = min(amount, remaining_change)
            amount -= dec
            remaining_change -= dec
        if amount > 0:
            sale.payments.append(SalePayment(method=p.method, amount=amount))
    if boleto_amount > 0:
        sale.boletos = boleto_svc.build(ctx.store_id, customer.id, boleto_amount, data.boleto_plan, today)
    db.add(sale)
    db.flush()

    for item in items:
        p = products[item.product_id]
        apply_movement(
            db, stocks[p.id], -item.quantity, MovementKind.venda,
            user_id=ctx.user.id, allow_negative=ctx.store.allow_negative_stock,
            product_name=p.name, reference=f"venda #{number}", unit_cost=p.cost,
        )

    if fiado_amount > 0:
        db.add(
            Credit(
                store_id=ctx.store_id, customer_id=customer.id, sale_id=sale.id,
                amount=fiado_amount, due_date=today + timedelta(days=FIADO_DAYS),
            )
        )
    db.flush()
    return sale


def cancel_sale(ctx: Ctx, sale: Sale, reason: str) -> Sale:
    db = ctx.db
    db.refresh(sale, with_for_update=True)
    if sale.status != SaleStatus.concluida:
        raise BusinessError("Venda já cancelada", 409)

    if ctx.user.role == Role.operador:
        own_session = cash_svc.open_session_for(db, sale.unit_id, ctx.user.id)
        if not own_session or sale.cash_session_id != own_session.id:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Operador só cancela vendas do próprio caixa aberto")

    credit = db.scalars(select(Credit).where(Credit.sale_id == sale.id).with_for_update()).first()
    if credit and credit.paid_amount > 0:
        raise BusinessError("Fiado desta venda já recebeu pagamento; não é possível cancelar automaticamente")

    boleto_svc.cancel_for_sale(db, sale)

    cash_amount = money(sum((p.amount for p in sale.payments if p.method == PaymentMethod.dinheiro), Decimal("0")))
    if cash_amount > 0:
        session = cash_svc.require_open_session(db, sale.unit_id, ctx.user.id)
        cash_svc.add_movement(
            db, session, CashMovementKind.estorno, cash_amount, ctx.user.id,
            note=f"Cancelamento venda #{sale.number}", reference=str(sale.id),
        )

    stocks = lock_stock(db, sale.store_id, sale.unit_id, [i.product_id for i in sale.items])
    for item in sale.items:
        apply_movement(
            db, stocks[item.product_id], item.quantity, MovementKind.cancelamento,
            user_id=ctx.user.id, allow_negative=True, reference=f"cancelamento venda #{sale.number}",
            unit_cost=item.unit_cost,
        )
    if credit:
        credit.status = CreditStatus.cancelado

    # o pedido de origem volta a ficar aberto para poder ser refeito
    for order in db.scalars(select(CustomerOrder).where(CustomerOrder.sale_id == sale.id).with_for_update()):
        order.status, order.sale_id = OrderStatus.aberto, None

    sale.status = SaleStatus.cancelada
    sale.cancelled_at = datetime.now(UTC)
    sale.cancelled_by = ctx.user.id
    sale.cancel_reason = reason
    db.flush()
    return sale
