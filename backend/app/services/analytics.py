"""Indicadores calculados no banco, no fuso da loja, com lucro real (custo registrado na venda)."""
import uuid
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import and_, case, func, select
from sqlalchemy.orm import Session

from ..models import (
    PaymentMethod,
    Product,
    Sale,
    SaleItem,
    SalePayment,
    SaleStatus,
    User,
)
from .money import money
from .timeutil import local_date, local_dow, local_hour


def _pct(a: Decimal, b: Decimal) -> Decimal | None:
    if not b:
        return None
    return (Decimal(a) / Decimal(b) * 100).quantize(Decimal("0.1"))


def _delta(cur: Decimal, prev: Decimal) -> Decimal | None:
    if not prev:
        return None
    return ((Decimal(cur) - Decimal(prev)) / Decimal(prev) * 100).quantize(Decimal("0.1"))


def _sale_filter(store_id: uuid.UUID, unit_id: uuid.UUID | None, start: date, end: date, tz: str, status=SaleStatus.concluida):
    conds = [
        Sale.store_id == store_id,
        local_date(Sale.created_at, tz) >= start,
        local_date(Sale.created_at, tz) <= end,
    ]
    if status is not None:
        conds.append(Sale.status == status)
    if unit_id:
        conds.append(Sale.unit_id == unit_id)
    return and_(*conds)


def kpis(db: Session, store_id, unit_id, start: date, end: date, tz: str) -> dict:
    f = _sale_filter(store_id, unit_id, start, end, tz)
    count, revenue, cost, list_sub = db.execute(
        select(
            func.count(Sale.id),
            func.coalesce(func.sum(Sale.total), 0),
            func.coalesce(func.sum(Sale.cost_total), 0),
            func.coalesce(func.sum(Sale.list_subtotal), 0),
        ).where(f)
    ).one()
    cf = _sale_filter(store_id, unit_id, start, end, tz, status=SaleStatus.cancelada)
    c_count, c_value = db.execute(
        select(func.count(Sale.id), func.coalesce(func.sum(Sale.total), 0)).where(cf)
    ).one()
    revenue, cost = money(revenue), money(cost)
    profit = money(revenue - cost)
    return {
        "start": start,
        "end": end,
        "sales_count": count,
        "revenue": revenue,
        "cost": cost,
        "gross_profit": profit,
        "margin_pct": _pct(profit, revenue),
        "avg_ticket": money(revenue / count) if count else Decimal("0"),
        "discounts": money(Decimal(list_sub) - revenue),
        "cancelled_count": c_count,
        "cancelled_value": money(c_value),
    }


def summary(db: Session, store_id, unit_id, start: date, end: date, tz: str) -> dict:
    days = (end - start).days + 1
    prev_end = start - timedelta(days=1)
    prev_start = prev_end - timedelta(days=days - 1)
    cur = kpis(db, store_id, unit_id, start, end, tz)
    prev = kpis(db, store_id, unit_id, prev_start, prev_end, tz)
    f = _sale_filter(store_id, unit_id, start, end, tz)

    d = local_date(Sale.created_at, tz)
    by_day = [
        {"date": day, "revenue": money(r), "profit": money(r - c), "count": n}
        for day, r, c, n in db.execute(
            select(d, func.sum(Sale.total), func.sum(Sale.cost_total), func.count(Sale.id))
            .where(f).group_by(d).order_by(d)
        )
    ]
    by_payment = [
        {"method": m.value, "amount": money(a)}
        for m, a in db.execute(
            select(SalePayment.method, func.sum(SalePayment.amount))
            .join(Sale, Sale.id == SalePayment.sale_id).where(f)
            .group_by(SalePayment.method).order_by(func.sum(SalePayment.amount).desc())
        )
    ]
    h = local_hour(Sale.created_at, tz)
    by_hour = [
        {"hour": int(hr), "revenue": money(r), "count": n}
        for hr, r, n in db.execute(
            select(h, func.sum(Sale.total), func.count(Sale.id)).where(f).group_by(h).order_by(h)
        )
    ]
    w = local_dow(Sale.created_at, tz)
    by_weekday = [
        {"weekday": int(wd), "revenue": money(r), "count": n}
        for wd, r, n in db.execute(
            select(w, func.sum(Sale.total), func.count(Sale.id)).where(f).group_by(w).order_by(w)
        )
    ]
    line_cost = SaleItem.quantity * SaleItem.unit_cost
    # rateio do desconto geral proporcional ao valor do item
    disc_share = case((Sale.subtotal > 0, SaleItem.total / Sale.subtotal * Sale.discount), else_=0)
    net = SaleItem.total - disc_share
    by_category = [
        {"category": cat, "revenue": money(r), "profit": money(r - c), "margin_pct": _pct(r - c, r)}
        for cat, r, c in db.execute(
            select(Product.category, func.sum(net), func.sum(line_cost))
            .join(Sale, Sale.id == SaleItem.sale_id).join(Product, Product.id == SaleItem.product_id)
            .where(f).group_by(Product.category).order_by(func.sum(net).desc())
        )
    ]
    top_products = [
        {"product_id": str(pid), "name": name, "quantity": q, "revenue": money(r), "profit": money(r - c), "margin_pct": _pct(r - c, r)}
        for pid, name, q, r, c in db.execute(
            select(SaleItem.product_id, func.max(SaleItem.name), func.sum(SaleItem.quantity), func.sum(net), func.sum(line_cost))
            .join(Sale, Sale.id == SaleItem.sale_id).where(f)
            .group_by(SaleItem.product_id).order_by(func.sum(net).desc()).limit(15)
        )
    ]
    by_operator = []
    all_f = _sale_filter(store_id, unit_id, start, end, tz, status=None)
    for uid, name, n, r, disc, canc in db.execute(
        select(
            Sale.user_id, User.name,
            func.count(Sale.id).filter(Sale.status == SaleStatus.concluida),
            func.coalesce(func.sum(Sale.total).filter(Sale.status == SaleStatus.concluida), 0),
            func.coalesce(func.sum(Sale.list_subtotal - Sale.total).filter(Sale.status == SaleStatus.concluida), 0),
            func.count(Sale.id).filter(Sale.status == SaleStatus.cancelada),
        ).join(User, User.id == Sale.user_id).where(all_f).group_by(Sale.user_id, User.name)
    ):
        by_operator.append({
            "user_id": str(uid), "name": name, "count": n, "revenue": money(r),
            "discounts": money(disc), "cancelled": canc,
            "avg_ticket": money(r / n) if n else Decimal("0"),
        })
    by_operator.sort(key=lambda x: x["revenue"], reverse=True)

    return {
        "period": cur,
        "previous": prev,
        "deltas": {
            "revenue": _delta(cur["revenue"], prev["revenue"]),
            "gross_profit": _delta(cur["gross_profit"], prev["gross_profit"]),
            "sales_count": _delta(cur["sales_count"], prev["sales_count"]),
            "avg_ticket": _delta(cur["avg_ticket"], prev["avg_ticket"]),
        },
        "by_day": by_day,
        "by_payment": by_payment,
        "by_hour": by_hour,
        "by_weekday": by_weekday,
        "by_category": by_category,
        "top_products": top_products,
        "by_operator": by_operator,
    }


def product_velocity(db: Session, store_id, unit_id, today: date, tz: str, window: int = 28) -> dict[uuid.UUID, dict]:
    """Por produto: quantidade vendida na janela, nos últimos 7 dias, nos 7 anteriores, e última venda."""
    start = today - timedelta(days=window - 1)
    d = local_date(Sale.created_at, tz)
    conds = [Sale.store_id == store_id, Sale.status == SaleStatus.concluida]
    if unit_id:
        conds.append(Sale.unit_id == unit_id)
    rows = db.execute(
        select(
            SaleItem.product_id,
            func.coalesce(func.sum(SaleItem.quantity).filter(d >= start), 0),
            func.coalesce(func.sum(SaleItem.quantity).filter(d > today - timedelta(days=7)), 0),
            func.coalesce(func.sum(SaleItem.quantity).filter(and_(d <= today - timedelta(days=7), d > today - timedelta(days=14))), 0),
            func.coalesce(func.sum(SaleItem.total).filter(d >= start), 0),
            func.max(d),
        )
        .join(Sale, Sale.id == SaleItem.sale_id)
        .where(*conds)
        .group_by(SaleItem.product_id)
    )
    return {
        pid: {
            "qty_window": Decimal(qw),
            "qty_7d": Decimal(q7),
            "qty_prev_7d": Decimal(qp),
            "revenue_window": money(rw),
            "daily": Decimal(qw) / window,
            "last_sale": last,
        }
        for pid, qw, q7, qp, rw, last in rows
    }


PAYMENT_LABELS = {
    PaymentMethod.dinheiro.value: "Dinheiro",
    PaymentMethod.pix.value: "Pix",
    PaymentMethod.debito.value: "Débito",
    PaymentMethod.credito.value: "Crédito",
    PaymentMethod.fiado.value: "Fiado",
    PaymentMethod.boleto.value: "Boleto",
}
