import uuid
from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from ..errors import BusinessError
from ..models import MovementKind, Product, Stock, StockMovement
from .money import qty


def effective_price(p: Product, today: date | None = None) -> Decimal:
    today = today or date.today()
    if p.promo_price is not None and (p.promo_until is None or p.promo_until >= today):
        return p.promo_price
    return p.price


def lock_stock(db: Session, store_id: uuid.UUID, unit_id: uuid.UUID, product_ids: list[uuid.UUID]) -> dict[uuid.UUID, Stock]:
    """Garante a linha de estoque e a trava (FOR UPDATE) em ordem determinística, evitando deadlock."""
    ids = sorted(set(product_ids), key=str)
    if not ids:
        return {}
    db.execute(
        insert(Stock)
        .values([{"id": uuid.uuid4(), "store_id": store_id, "unit_id": unit_id, "product_id": pid, "quantity": 0} for pid in ids])
        .on_conflict_do_nothing(constraint="uq_stock_product_unit")
    )
    rows = db.scalars(
        select(Stock)
        .where(Stock.unit_id == unit_id, Stock.product_id.in_(ids))
        .order_by(Stock.product_id)
        .with_for_update()
    ).all()
    return {r.product_id: r for r in rows}


def apply_movement(
    db: Session,
    stock: Stock,
    delta: Decimal,
    kind: MovementKind,
    *,
    user_id: uuid.UUID | None,
    allow_negative: bool,
    product_name: str = "",
    reference: str | None = None,
    note: str | None = None,
    unit_cost: Decimal | None = None,
) -> StockMovement:
    delta = qty(delta)
    new_balance = qty(stock.quantity + delta)
    if new_balance < 0 and not allow_negative:
        raise BusinessError(
            f"Estoque insuficiente para {product_name or 'o produto'}: disponível {qty(stock.quantity)}, solicitado {abs(delta)}"
        )
    stock.quantity = new_balance
    mov = StockMovement(
        store_id=stock.store_id,
        unit_id=stock.unit_id,
        product_id=stock.product_id,
        user_id=user_id,
        kind=kind,
        quantity=delta,
        balance_after=new_balance,
        unit_cost=unit_cost,
        reference=reference,
        note=note,
    )
    db.add(mov)
    return mov


def stock_map(db: Session, unit_id: uuid.UUID, product_ids=None) -> dict[uuid.UUID, Decimal]:
    q = select(Stock.product_id, Stock.quantity).where(Stock.unit_id == unit_id)
    if product_ids is not None:
        q = q.where(Stock.product_id.in_(product_ids))
    return {pid: qn for pid, qn in db.execute(q)}
