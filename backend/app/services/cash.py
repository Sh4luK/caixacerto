import uuid
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..errors import BusinessError
from ..models import CashMovement, CashMovementKind, CashSession, PaymentMethod, Sale, SalePayment, SaleStatus
from .money import money


def open_session_for(db: Session, unit_id: uuid.UUID, user_id: uuid.UUID, lock: bool = False) -> CashSession | None:
    q = select(CashSession).where(
        CashSession.unit_id == unit_id, CashSession.opened_by == user_id, CashSession.status == "aberto"
    )
    if lock:
        q = q.with_for_update()
    return db.scalars(q).first()


def require_open_session(db: Session, unit_id: uuid.UUID, user_id: uuid.UUID) -> CashSession:
    s = open_session_for(db, unit_id, user_id, lock=True)
    if not s:
        raise BusinessError("Abra o caixa antes de registrar esta operação", 409)
    return s


def session_summary(db: Session, session: CashSession) -> dict:
    """Dinheiro esperado = abertura + vendas em dinheiro + suprimentos + fiado recebido em dinheiro
    - sangrias - estornos. Vendas canceladas continuam contando a entrada; o estorno registra a saída."""
    cash_sales = db.scalar(
        select(func.coalesce(func.sum(SalePayment.amount), 0))
        .join(Sale, Sale.id == SalePayment.sale_id)
        .where(Sale.cash_session_id == session.id, SalePayment.method == PaymentMethod.dinheiro)
    )
    by_method = {
        m.value: Decimal("0") for m in PaymentMethod
    }
    for method, total in db.execute(
        select(SalePayment.method, func.sum(SalePayment.amount))
        .join(Sale, Sale.id == SalePayment.sale_id)
        .where(Sale.cash_session_id == session.id, Sale.status == SaleStatus.concluida)
        .group_by(SalePayment.method)
    ):
        by_method[method.value] = money(total)
    moves = {k.value: Decimal("0") for k in CashMovementKind}
    for kind, total in db.execute(
        select(CashMovement.kind, func.sum(CashMovement.amount))
        .where(CashMovement.session_id == session.id)
        .group_by(CashMovement.kind)
    ):
        moves[kind.value] = money(total)
    sales_count, sales_total = db.execute(
        select(func.count(Sale.id), func.coalesce(func.sum(Sale.total), 0)).where(
            Sale.cash_session_id == session.id, Sale.status == SaleStatus.concluida
        )
    ).one()
    expected = money(
        session.opening_amount
        + Decimal(cash_sales)
        + moves["suprimento"]
        + moves["recebimento_fiado"]
        - moves["sangria"]
        - moves["estorno"]
    )
    return {
        "id": str(session.id),
        "status": session.status,
        "opened_at": session.opened_at,
        "closed_at": session.closed_at,
        "opening_amount": money(session.opening_amount),
        "cash_sales": money(cash_sales),
        "movements": moves,
        "sales_by_method": by_method,
        "sales_count": sales_count,
        "sales_total": money(sales_total),
        "expected_cash": expected,
        "counted_amount": session.counted_amount,
        "difference": session.difference,
    }


def add_movement(db: Session, session: CashSession, kind: CashMovementKind, amount: Decimal, user_id, note=None, reference=None) -> CashMovement:
    if session.status != "aberto":
        raise BusinessError("Caixa fechado", 409)
    amount = money(amount)
    if kind in (CashMovementKind.sangria, CashMovementKind.estorno):
        available = session_summary(db, session)["expected_cash"]
        if amount > available:
            raise BusinessError(f"Dinheiro insuficiente no caixa: esperado R$ {available}")
    mv = CashMovement(
        store_id=session.store_id, session_id=session.id, user_id=user_id, kind=kind, amount=amount, note=note, reference=reference
    )
    db.add(mv)
    db.flush()
    return mv


def close_session(db: Session, session: CashSession, counted: Decimal, user_id, note=None) -> dict:
    if session.status != "aberto":
        raise BusinessError("Caixa já está fechado", 409)
    summary = session_summary(db, session)
    session.counted_amount = money(counted)
    session.expected_amount = summary["expected_cash"]
    session.difference = money(session.counted_amount - session.expected_amount)
    session.status = "fechado"
    session.closed_by = user_id
    session.closed_at = datetime.now(UTC)
    session.note = note
    db.flush()
    return session_summary(db, session)
