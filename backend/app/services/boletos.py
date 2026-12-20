"""Boletos parcelados em 3x. O título é emitido no banco da loja; o sistema controla
parcelas e vencimentos e guarda o arquivo e a linha digitável."""
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..errors import BusinessError
from ..models import Boleto, BoletoStatus, Customer, Sale
from ..schemas import BoletoOut
from .money import CENT
from .timeutil import store_today

PLANS = {"10_20_30": (10, 20, 30), "20_25_30": (20, 25, 30)}
MAX_FILE = 5 * 1024 * 1024
SIGNATURES = ((b"%PDF-", "application/pdf"), (b"\x89PNG\r\n\x1a\n", "image/png"), (b"\xff\xd8\xff", "image/jpeg"))


def split(amount: Decimal, parts: int) -> list[Decimal]:
    """Divide em centavos; a sobra vai para as primeiras parcelas."""
    base, extra = divmod(int(amount / CENT), parts)
    if base == 0:
        raise BusinessError("Valor baixo demais para parcelar em boleto")
    return [(base + (k < extra)) * CENT for k in range(parts)]


def build(store_id: uuid.UUID, customer_id: uuid.UUID, amount: Decimal, plan: str, today: date) -> list[Boleto]:
    days = PLANS[plan]
    return [
        Boleto(store_id=store_id, customer_id=customer_id, installment=k, installments=len(days),
               amount=value, due_date=today + timedelta(days=d))
        for k, (value, d) in enumerate(zip(split(amount, len(days)), days, strict=True), start=1)
    ]


def to_out(b: Boleto, sale: Sale, customer: Customer, tz: str) -> BoletoOut:
    o = BoletoOut.model_validate(b)
    o.sale_number, o.customer_name, o.customer_phone = sale.number, customer.name, customer.phone
    o.overdue = b.status == BoletoStatus.aberto and b.due_date < store_today(tz)
    return o


def cancel_for_sale(db: Session, sale: Sale) -> None:
    rows = db.scalars(
        select(Boleto).where(Boleto.sale_id == sale.id).with_for_update().execution_options(populate_existing=True)
    ).all()
    if any(b.status == BoletoStatus.pago for b in rows):
        raise BusinessError("Há boleto pago nesta venda; reabra o boleto antes de cancelar")
    for b in rows:
        b.status = BoletoStatus.cancelado


def set_paid(b: Boleto, paid: bool, user_id: uuid.UUID) -> None:
    if b.status == BoletoStatus.cancelado:
        raise BusinessError("Boleto cancelado", 409)
    b.status = BoletoStatus.pago if paid else BoletoStatus.aberto
    b.paid_at = datetime.now(UTC) if paid else None
    b.paid_by = user_id if paid else None


def attach(b: Boleto, name: str | None, data: bytes) -> None:
    if b.status == BoletoStatus.cancelado:
        raise BusinessError("Boleto cancelado", 409)
    if len(data) > MAX_FILE:
        raise BusinessError("Arquivo maior que 5 MB")
    kind = next((t for sig, t in SIGNATURES if data.startswith(sig)), None)
    if not kind:
        raise BusinessError("Envie o boleto em PDF, PNG ou JPG")
    # nome vira cabeçalho HTTP no download: sem caminho, controle ou aspas
    clean = "".join(c for c in (name or "").replace("\\", "/").split("/")[-1] if c.isprintable() and c != '"')
    b.file_name = clean[-160:] or f"boleto-{b.installment}"
    b.file_type, b.file_data = kind, data
