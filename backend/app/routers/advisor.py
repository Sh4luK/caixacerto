import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select

from ..audit import audit
from ..deps import ANY, MANAGER, Ctx
from ..errors import BusinessError, not_found
from ..models import (
    AdvisorConversation,
    Insight,
    InsightStatus,
    MovementKind,
    Product,
    Unit,
)
from ..schemas import ChatIn, PurchaseIn, PurchaseItemIn
from ..services import ai, analytics, insights
from ..services.money import money
from ..services.stock import apply_movement, lock_stock
from ..services.timeutil import store_today
from .operations import create_purchase_order, purchase_out

router = APIRouter(tags=["relatórios e assessora"])


# ------------------------------------------------------------------ relatórios
@router.get("/reports/summary")
def report_summary(
    start: date | None = None, end: date | None = None, all_units: bool = False, ctx: Ctx = Depends(MANAGER),
):
    today = store_today(ctx.store.timezone)
    end = end or today
    start = start or end - timedelta(days=29)
    if start > end:
        raise BusinessError("Data inicial maior que a final")
    if (end - start).days > 366:
        raise BusinessError("Período máximo de 366 dias")
    return analytics.summary(ctx.db, ctx.store_id, None if all_units else ctx.unit.id, start, end, ctx.store.timezone)


@router.get("/dashboard")
def dashboard(ctx: Ctx = Depends(ANY)):
    tz = ctx.store.timezone
    today = store_today(tz)
    k_today = analytics.kpis(ctx.db, ctx.store_id, ctx.unit.id, today, today, tz)
    same_day_last_week = today - timedelta(days=7)
    k_lw = analytics.kpis(ctx.db, ctx.store_id, ctx.unit.id, same_day_last_week, same_day_last_week, tz)
    out = {"today": k_today, "same_day_last_week": k_lw}
    if ctx.user.role.value != "operador":
        out["month"] = analytics.kpis(ctx.db, ctx.store_id, ctx.unit.id, today.replace(day=1), today, tz)
        out["last_30"] = analytics.summary(ctx.db, ctx.store_id, ctx.unit.id, today - timedelta(days=29), today, tz)["by_day"]
        recs = insights.active(ctx.db, ctx.store_id, limit=200)
        out["insights"] = {
            "total": len(recs),
            "alta": sum(1 for r in recs if r.severity == "alta"),
            "impact": money(sum((r.impact_value for r in recs), Decimal("0"))),
            "top": [insights.serialize(r) for r in recs[:5]],
        }
    return out


# ------------------------------------------------------------------ recomendações
@router.get("/advisor/insights")
def list_insights(status_: str = Query("nova", alias="status"), ctx: Ctx = Depends(MANAGER)):
    if status_ == "nova":
        rows = insights.active(ctx.db, ctx.store_id, limit=300)
    else:
        rows = ctx.db.scalars(
            select(Insight).where(Insight.store_id == ctx.store_id, Insight.status == InsightStatus(status_))
            .order_by(Insight.updated_at.desc()).limit(200)
        ).all()
    units = {u.id: u.name for u in ctx.db.scalars(select(Unit).where(Unit.store_id == ctx.store_id))}
    out = []
    for r in rows:
        d = insights.serialize(r)
        d["unit_name"] = units.get(r.unit_id)
        out.append(d)
    return out


@router.post("/advisor/insights/refresh")
def refresh_insights(ctx: Ctx = Depends(MANAGER)):
    res = insights.refresh(ctx.db, ctx.store)
    ctx.db.commit()
    return res


def _get_insight(ctx: Ctx, iid: uuid.UUID) -> Insight:
    i = ctx.db.get(Insight, iid, with_for_update=True)
    if not i or i.store_id != ctx.store_id:
        raise not_found("Recomendação")
    if i.status != InsightStatus.nova:
        raise BusinessError("Recomendação já tratada", 409)
    return i


def _product(ctx: Ctx, pid: str) -> Product:
    p = ctx.db.get(Product, uuid.UUID(pid))
    if not p or p.store_id != ctx.store_id:
        raise not_found("Produto")
    return p


@router.post("/advisor/insights/{iid}/apply")
def apply_insight(iid: uuid.UUID, ctx: Ctx = Depends(MANAGER)):
    """Executa a ação recomendada. Cada tipo de ação é validado novamente no momento da aplicação."""
    i = _get_insight(ctx, iid)
    a = i.action or {}
    kind = a.get("type")
    today = store_today(ctx.store.timezone)
    result: dict = {"type": kind}

    if kind == "create_purchase":
        unit_id = uuid.UUID(a["unit_id"])
        unit = ctx.db.get(Unit, unit_id)
        if not unit or unit.store_id != ctx.store_id:
            raise not_found("Unidade")
        ctx_unit = ctx.unit
        ctx.unit = unit
        try:
            order = create_purchase_order(ctx, PurchaseIn(
                supplier_id=uuid.UUID(a["supplier_id"]) if a.get("supplier_id") else None,
                items=[PurchaseItemIn(product_id=uuid.UUID(x["product_id"]), quantity=Decimal(x["quantity"]), unit_cost=Decimal(x["unit_cost"])) for x in a["items"]],
                note=f"Sugerido pela AssessorIA: {i.title}",
            ), source="assessora")
        finally:
            ctx.unit = ctx_unit
        result["purchase"] = purchase_out(ctx, order)
    elif kind == "set_price":
        p = _product(ctx, a["product_id"])
        new = money(Decimal(a["price"]))
        if new <= 0:
            raise BusinessError("Preço inválido")
        result["before"], result["after"] = str(p.price), str(new)
        p.price = new
        if a.get("clear_promo") or (p.promo_price is not None and p.promo_price >= new):
            p.promo_price, p.promo_until = None, None
    elif kind == "set_promo":
        p = _product(ctx, a["product_id"])
        promo = money(Decimal(a["promo_price"]))
        if promo >= p.price:
            raise BusinessError("Promoção deve ser menor que o preço atual")
        p.promo_price = promo
        p.promo_until = date.fromisoformat(a["until"]) if a.get("until") else today + timedelta(days=int(a.get("days", 15)))
        result["promo_price"], result["promo_until"] = str(p.promo_price), str(p.promo_until)
    elif kind == "set_min_stock":
        for x in a["items"]:
            _product(ctx, x["product_id"]).min_stock = Decimal(x["min_stock"])
        result["updated"] = len(a["items"])
    elif kind == "register_loss":
        p = _product(ctx, a["product_id"])
        unit_id = uuid.UUID(a["unit_id"])
        st = lock_stock(ctx.db, ctx.store_id, unit_id, [p.id])[p.id]
        q = min(Decimal(a["quantity"]), max(st.quantity, Decimal("0")))
        if q > 0:
            apply_movement(ctx.db, st, -q, MovementKind.perda, user_id=ctx.user.id, allow_negative=False,
                           product_name=p.name, note="Vencido (AssessorIA)", unit_cost=p.cost)
        p.expiry_date = None
        result["quantity"] = str(q)
    elif kind == "charge_customer":
        result["phone"], result["amount"], result["name"] = a.get("phone"), a.get("amount"), a.get("name")
    else:
        raise BusinessError("Esta recomendação não tem ação automática; marque como resolvida ou descarte")

    i.status = InsightStatus.aplicada
    i.resolved_at = datetime.now(UTC)
    i.resolved_by = ctx.user.id
    audit(ctx, "aplicar_recomendacao", "insight", i.id, tipo=kind, titulo=i.title)
    ctx.db.commit()
    return result


@router.post("/advisor/insights/{iid}/dismiss")
def dismiss_insight(iid: uuid.UUID, resolved: bool = False, ctx: Ctx = Depends(MANAGER)):
    i = _get_insight(ctx, iid)
    i.status = InsightStatus.resolvida if resolved else InsightStatus.descartada
    i.resolved_at = datetime.now(UTC)
    i.resolved_by = ctx.user.id
    audit(ctx, "descartar_recomendacao" if not resolved else "resolver_recomendacao", "insight", i.id, titulo=i.title)
    ctx.db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ briefing e chat
@router.get("/advisor/status")
def advisor_status(ctx: Ctx = Depends(MANAGER)):
    from ..config import get_settings
    return {"ai_enabled": ai.ai_enabled(), "model": get_settings().advisor_model if ai.ai_enabled() else None}


@router.get("/advisor/briefing")
def get_briefing(force: bool = False, ctx: Ctx = Depends(MANAGER)):
    b = ai.briefing(ctx.db, ctx.store, force=force)
    ctx.db.commit()
    return {"day": b.day, "content": b.content, "generated_by": b.generated_by, "created_at": b.created_at,
            "summary": ai.briefing_summary(ctx.db, ctx.store)}


@router.get("/advisor/conversations")
def conversations(ctx: Ctx = Depends(MANAGER)):
    rows = ctx.db.scalars(
        select(AdvisorConversation).where(AdvisorConversation.store_id == ctx.store_id, AdvisorConversation.user_id == ctx.user.id)
        .order_by(AdvisorConversation.updated_at.desc()).limit(50)
    )
    return [{"id": str(c.id), "title": c.title, "updated_at": c.updated_at} for c in rows]


def _conv(ctx: Ctx, cid: uuid.UUID) -> AdvisorConversation:
    c = ctx.db.get(AdvisorConversation, cid)
    if not c or c.store_id != ctx.store_id or c.user_id != ctx.user.id:
        raise not_found("Conversa")
    return c


@router.get("/advisor/conversations/{cid}")
def conversation(cid: uuid.UUID, ctx: Ctx = Depends(MANAGER)):
    c = _conv(ctx, cid)
    return {"id": str(c.id), "title": c.title, "messages": ai.display_messages(c.messages)}


@router.post("/advisor/chat")
def chat(data: ChatIn, ctx: Ctx = Depends(MANAGER)):
    conv = _conv(ctx, data.conversation_id) if data.conversation_id else None
    history = list(conv.messages) if conv else []
    messages, answer = ai.chat(ctx.db, ctx.store, ctx.unit, history, data.message)
    if conv is None:
        conv = AdvisorConversation(store_id=ctx.store_id, user_id=ctx.user.id, unit_id=ctx.unit.id,
                                   title=data.message[:120], messages=messages)
        ctx.db.add(conv)
    else:
        conv.messages = messages
    ctx.db.commit()
    return {"conversation_id": str(conv.id), "answer": answer, "messages": ai.display_messages(messages)}


@router.delete("/advisor/conversations/{cid}", status_code=204)
def delete_conversation(cid: uuid.UUID, ctx: Ctx = Depends(MANAGER)):
    ctx.db.delete(_conv(ctx, cid))
    ctx.db.commit()
