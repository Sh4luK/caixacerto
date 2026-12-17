import uuid
from datetime import date
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..errors import BusinessError
from ..models import (
    CashMovementKind,
    Credit,
    CreditStatus,
    Customer,
    CustomerPayment,
    PaymentMethod,
)
from . import cash as cash_svc
from .money import money


def open_balance(db: Session, customer_id: uuid.UUID) -> Decimal:
    return money(
        db.scalar(
            select(func.coalesce(func.sum(Credit.amount - Credit.paid_amount), 0)).where(
                Credit.customer_id == customer_id, Credit.status == CreditStatus.aberto
            )
        )
    )


def balances(db: Session, store_id: uuid.UUID) -> dict[uuid.UUID, tuple[Decimal, date | None]]:
    rows = db.execute(
        select(
            Credit.customer_id,
            func.sum(Credit.amount - Credit.paid_amount),
            func.min(Credit.created_at),
        )
        .where(Credit.store_id == store_id, Credit.status == CreditStatus.aberto)
        .group_by(Credit.customer_id)
    )
    return {cid: (money(bal), oldest.date() if oldest else None) for cid, bal, oldest in rows}


def check_limit(db: Session, customer: Customer, amount: Decimal) -> None:
    if customer.credit_limit <= 0:
        raise BusinessError(f"{customer.name} não tem limite de fiado liberado")
    bal = open_balance(db, customer.id)
    if bal + amount > customer.credit_limit:
        raise BusinessError(
            f"Limite de fiado excedido para {customer.name}: em aberto R$ {bal}, limite R$ {money(customer.credit_limit)}"
        )


def receive(db: Session, customer: Customer, amount: Decimal, method: PaymentMethod, unit_id, user_id) -> dict:
    """Recebimento parcial ou total, alocado nas dívidas mais antigas primeiro.
    Em dinheiro, entra no caixa aberto do operador."""
    amount = money(amount)
    credits = db.scalars(
        select(Credit)
        .where(Credit.customer_id == customer.id, Credit.status == CreditStatus.aberto)
        .order_by(Credit.created_at)
        .with_for_update()
    ).all()
    total_open = money(sum((c.amount - c.paid_amount for c in credits), Decimal("0")))
    if total_open <= 0:
        raise BusinessError("Cliente sem fiado em aberto")
    if amount > total_open:
        raise BusinessError(f"Valor maior que o saldo em aberto (R$ {total_open})")

    session = None
    if method == PaymentMethod.dinheiro:
        session = cash_svc.require_open_session(db, unit_id, user_id)

    payment = CustomerPayment(
        store_id=customer.store_id,
        customer_id=customer.id,
        user_id=user_id,
        cash_session_id=session.id if session else None,
        method=method,
        amount=amount,
    )
    db.add(payment)
    db.flush()

    remaining = amount
    for c in credits:
        if remaining <= 0:
            break
        due = c.amount - c.paid_amount
        part = min(due, remaining)
        c.paid_amount = money(c.paid_amount + part)
        remaining -= part
        if c.paid_amount >= c.amount:
            c.status = CreditStatus.pago

    if session:
        cash_svc.add_movement(
            db, session, CashMovementKind.recebimento_fiado, amount, user_id,
            note=f"Fiado - {customer.name}", reference=str(payment.id),
        )
    return {"payment_id": str(payment.id), "received": amount, "balance": money(total_open - amount)}
