"""Motor de diagnóstico da AssessorIA.

Regras determinísticas e auditáveis: cada recomendação traz evidência (números usados),
impacto estimado em R$ e, quando possível, uma ação aplicável com um clique.
A IA generativa (services/ai.py) explica, prioriza e conversa sobre esses dados;
ela não inventa números, consulta-os pelas mesmas funções.
"""
import math
import uuid
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from statistics import median

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models import (
    CashSession,
    Credit,
    CreditStatus,
    Customer,
    Insight,
    InsightStatus,
    PaymentMethod,
    Product,
    Sale,
    SalePayment,
    SaleStatus,
    Store,
    Supplier,
    Unit,
    User,
)
from . import analytics
from .money import money, qty
from .stock import effective_price, stock_map
from .timeutil import local_date, store_today

SEV_ORDER = {"alta": 0, "media": 1, "baixa": 2}
DEFAULT_LEAD = 3
COVER_DAYS = 14  # dias de venda que um pedido deve cobrir além do prazo do fornecedor
STALE_DAYS = 30
EXPIRY_HORIZON = 20


def _num(v) -> float:
    return float(v) if v is not None else 0.0


def _round_qty(p: Product, q: Decimal) -> Decimal:
    if p.measure in ("un", "pct", "cx", "fd", "dz"):
        return Decimal(math.ceil(q))
    return qty(q)


def _ins(fp, category, kind, severity, title, description, impact=Decimal("0"), impact_label=None, action=None, evidence=None, unit_id=None):
    return {
        "fingerprint": fp,
        "category": category,
        "kind": kind,
        "severity": severity,
        "title": title,
        "description": description,
        "impact_value": money(impact),
        "impact_label": impact_label,
        "action": action,
        "evidence": evidence,
        "unit_id": unit_id,
    }


def brl(v) -> str:
    s = f"{Decimal(v):,.2f}"
    return "R$ " + s.replace(",", "X").replace(".", ",").replace("X", ".")


def fmt_qty(v) -> str:
    v = Decimal(v)
    return f"{v:.0f}" if v == v.to_integral_value() else f"{v:.3f}".rstrip("0").replace(".", ",")


# ------------------------------------------------------------------ estoque
def stock_insights(db: Session, store: Store, unit: Unit, products: list[Product], today: date) -> list[dict]:
    out: list[dict] = []
    vel = analytics.product_velocity(db, store.id, unit.id, today, store.timezone)
    stocks = stock_map(db, unit.id)
    reorder: dict[uuid.UUID | None, list[dict]] = defaultdict(list)

    for p in products:
        v = vel.get(p.id)
        daily = v["daily"] if v else Decimal("0")
        st = stocks.get(p.id, Decimal("0"))
        price = effective_price(p, today)
        unit_margin = price - p.cost
        lead = p.supplier.lead_time_days if p.supplier else DEFAULT_LEAD

        # Ruptura e risco de ruptura -> pedido de compra por fornecedor
        if daily > 0:
            cover = (st / daily) if st > 0 else Decimal("0")
            if cover < lead + 2:
                target = daily * (lead + COVER_DAYS)
                if p.max_stock:
                    target = min(target, p.max_stock)
                q = _round_qty(p, target - max(st, Decimal("0")))
                if q > 0:
                    reorder[p.supplier_id].append({
                        "product_id": str(p.id), "name": p.name, "quantity": str(q),
                        "unit_cost": str(p.cost), "stock": str(st), "daily": f"{daily:.2f}",
                        "cover_days": f"{cover:.1f}", "rupture": st <= 0,
                        "weekly_profit_at_risk": str(money(daily * 7 * max(unit_margin, Decimal("0")))),
                    })

        # Estoque parado
        if st > 0 and p.cost > 0:
            capital = money(st * p.cost)
            last = v["last_sale"] if v else None
            age = (today - p.created_at.date()).days if p.created_at else 999
            if (not v or v["qty_window"] == 0) and age >= STALE_DAYS and capital >= 50:
                promo = money(max(p.cost * Decimal("1.05"), p.price * Decimal("0.85")))
                if promo < p.price:
                    since = f"última venda em {last:%d/%m}" if last else "sem vendas registradas"
                    out.append(_ins(
                        f"parado:{unit.id}:{p.id}", "estoque", "estoque_parado",
                        "media" if capital >= 300 else "baixa",
                        f"{p.name}: {brl(capital)} parados no estoque",
                        f"{fmt_qty(st)} {p.measure} sem giro há mais de {STALE_DAYS} dias ({since}). "
                        f"Uma promoção de {brl(p.price)} para {brl(promo)} por 15 dias libera caixa "
                        f"e ainda mantém margem positiva. Se não girar, avalie devolver ao fornecedor ou parar de comprar.",
                        capital, "capital parado",
                        {"type": "set_promo", "product_id": str(p.id), "promo_price": str(promo), "days": 15},
                        {"estoque": str(st), "custo": str(p.cost), "ultima_venda": str(last) if last else None},
                        unit.id,
                    ))
            elif daily > 0 and st / daily > 90 and capital >= 200:
                out.append(_ins(
                    f"excesso:{unit.id}:{p.id}", "estoque", "excesso", "baixa",
                    f"{p.name}: estoque para {int(st / daily)} dias",
                    f"Você tem {fmt_qty(st)} {p.measure} e vende {daily:.1f}/dia. São {brl(capital)} imobilizados. "
                    f"Suspenda novas compras deste item até a cobertura cair para ~30 dias.",
                    capital, "capital imobilizado", None,
                    {"estoque": str(st), "venda_dia": f"{daily:.2f}"}, unit.id,
                ))

        # Validade
        if p.expiry_date and st > 0:
            days_left = (p.expiry_date - today).days
            if days_left < 0:
                out.append(_ins(
                    f"vencido:{unit.id}:{p.id}:{p.expiry_date}", "estoque", "vencido", "alta",
                    f"{p.name} vencido desde {p.expiry_date:%d/%m}",
                    f"{fmt_qty(st)} {p.measure} vencidos ainda no estoque. Retire da área de venda e registre a perda; "
                    f"vender produto vencido gera risco sanitário e multa.",
                    st * p.cost, "perda", {"type": "register_loss", "product_id": str(p.id), "unit_id": str(unit.id), "quantity": str(st)},
                    {"estoque": str(st), "validade": str(p.expiry_date)}, unit.id,
                ))
            elif days_left <= EXPIRY_HORIZON:
                expected = daily * days_left
                at_risk = st - expected
                if at_risk > 0:
                    promo = money(max(p.cost * Decimal("0.9"), p.price * Decimal("0.7")))
                    out.append(_ins(
                        f"validade:{unit.id}:{p.id}:{p.expiry_date}", "estoque", "validade",
                        "alta" if days_left <= 7 else "media",
                        f"{p.name} vence em {days_left} dias",
                        f"Estoque de {fmt_qty(st)} {p.measure}; no ritmo atual ({daily:.1f}/dia) vendem-se ~{fmt_qty(_round_qty(p, expected))} até {p.expiry_date:%d/%m}. "
                        f"Sobram ~{fmt_qty(_round_qty(p, at_risk))} em risco. Promoção agressiva agora ({brl(promo)}) custa menos que a perda total.",
                        at_risk * p.cost, "perda evitável",
                        {"type": "set_promo", "product_id": str(p.id), "promo_price": str(promo), "until": str(p.expiry_date)},
                        {"estoque": str(st), "venda_dia": f"{daily:.2f}", "validade": str(p.expiry_date)}, unit.id,
                    ))

    suppliers = {s.id: s for s in db.scalars(select(Supplier).where(Supplier.store_id == store.id))}
    for sup_id, items in reorder.items():
        sup = suppliers.get(sup_id)
        ruptures = [i for i in items if i["rupture"]]
        at_risk = sum((Decimal(i["weekly_profit_at_risk"]) for i in items), Decimal("0"))
        total = sum((Decimal(i["quantity"]) * Decimal(i["unit_cost"]) for i in items), Decimal("0"))
        sup_name = sup.name if sup else "sem fornecedor definido"
        names = ", ".join(i["name"] for i in sorted(items, key=lambda x: Decimal(x["weekly_profit_at_risk"]), reverse=True)[:4])
        extra = f" e mais {len(items) - 4}" if len(items) > 4 else ""
        desc = (
            f"{len(ruptures)} item(ns) já zerado(s) e {len(items) - len(ruptures)} com cobertura menor que o prazo de entrega "
            f"({sup.lead_time_days if sup else DEFAULT_LEAD} dias). Principais: {names}{extra}. "
            f"Pedido sugerido cobre {COVER_DAYS} dias de venda após a entrega, custo estimado {brl(total)}."
        )
        out.append(_ins(
            f"repor:{unit.id}:{sup_id}", "estoque", "reposicao", "alta" if ruptures else "media",
            f"Repor {len(items)} produto(s) — {sup_name}",
            desc, at_risk, "lucro em risco por semana",
            {"type": "create_purchase", "unit_id": str(unit.id), "supplier_id": str(sup_id) if sup_id else None,
             "items": [{"product_id": i["product_id"], "quantity": i["quantity"], "unit_cost": i["unit_cost"]} for i in items]},
            {"itens": items}, unit.id,
        ))
    return out


# ------------------------------------------------------------------ margem e mix
def margin_insights(db: Session, store: Store, products: list[Product], today: date) -> list[dict]:
    out: list[dict] = []
    vel = analytics.product_velocity(db, store.id, None, today, store.timezone)
    target = Decimal(store.target_margin) / 100
    by_cat: dict[str, list[float]] = defaultdict(list)
    for p in products:
        price = effective_price(p, today)
        if price > 0 and p.cost > 0:
            by_cat[p.category].append(_num((price - p.cost) / price))
    cat_median = {c: Decimal(str(median(v))) for c, v in by_cat.items() if v}

    for p in products:
        if p.cost <= 0:
            continue
        price = effective_price(p, today)
        daily = vel[p.id]["daily"] if p.id in vel else Decimal("0")
        if price <= p.cost:
            suggested = money(p.cost / (1 - target))
            in_promo = price != p.price
            reason = "a promoção ativa está abaixo do custo" if in_promo else "o preço de venda está abaixo do custo"
            out.append(_ins(
                f"prejuizo:{p.id}", "margem", "prejuizo", "alta",
                f"{p.name}: vendendo com prejuízo",
                f"Custo {brl(p.cost)}, preço praticado {brl(price)} — {reason}. Cada unidade vendida tira dinheiro do caixa. "
                f"Preço sugerido para a margem-alvo de {store.target_margin:.0f}%: {brl(suggested)}.",
                daily * 30 * (suggested - price), "lucro adicional/mês",
                {"type": "set_price", "product_id": str(p.id), "price": str(suggested), "clear_promo": in_promo},
                {"custo": str(p.cost), "preco": str(price), "venda_dia": f"{daily:.2f}"},
            ))
            continue
        margin = (price - p.cost) / price
        ref = max(cat_median.get(p.category, target), target * Decimal("0.6"))
        if daily > 0 and margin < ref * Decimal("0.5") and price == p.price:
            new_price = money(min(p.cost / (1 - ref), p.price * Decimal("1.15")))
            if new_price > p.price:
                out.append(_ins(
                    f"margem:{p.id}", "margem", "margem_baixa", "media",
                    f"{p.name}: margem de {margin * 100:.0f}% (categoria: {ref * 100:.0f}%)",
                    f"Item com giro ({daily:.1f}/dia) e margem muito abaixo da categoria {p.category}. "
                    f"Reajuste para {brl(new_price)} (+{(new_price / p.price - 1) * 100:.0f}%, limitado a 15% para não assustar o cliente). "
                    f"Confira o preço do concorrente antes de aplicar.",
                    daily * 30 * (new_price - p.price), "lucro adicional/mês",
                    {"type": "set_price", "product_id": str(p.id), "price": str(new_price)},
                    {"custo": str(p.cost), "preco": str(p.price), "margem_categoria": f"{ref:.3f}"},
                ))

    # Curva ABC por lucro (90 dias): itens A sem estoque mínimo
    vel90 = analytics.product_velocity(db, store.id, None, today, store.timezone, window=90)
    profits = []
    pmap = {p.id: p for p in products}
    for pid, v in vel90.items():
        p = pmap.get(pid)
        if p:
            profits.append((pid, v["revenue_window"] - v["qty_window"] * p.cost))
    profits.sort(key=lambda x: x[1], reverse=True)
    total_profit = sum((x[1] for x in profits if x[1] > 0), Decimal("0"))
    acc = Decimal("0")
    class_a = []
    for pid, pr in profits:
        if pr <= 0 or total_profit <= 0:
            break
        acc += pr
        class_a.append(pid)
        if acc / total_profit >= Decimal("0.8"):
            break
    missing_min = []
    for pid in class_a:
        p = pmap[pid]
        if p.min_stock <= 0:
            lead = p.supplier.lead_time_days if p.supplier else DEFAULT_LEAD
            daily = vel90[pid]["qty_window"] / 90
            missing_min.append({"product_id": str(pid), "name": p.name, "min_stock": str(_round_qty(p, daily * (lead + 3)))})
    if missing_min and class_a:
        share = len(class_a) / max(len(products), 1) * 100
        out.append(_ins(
            "abc:min_stock", "estoque", "curva_a_sem_minimo", "baixa",
            f"{len(missing_min)} produto(s) da curva A sem estoque mínimo",
            f"{len(class_a)} produtos ({share:.0f}% do mix) geram 80% do seu lucro bruto. "
            f"{len(missing_min)} deles não têm estoque mínimo, então a falta só é percebida quando o cliente pede. "
            f"Defina o mínimo sugerido (venda diária × (prazo do fornecedor + 3 dias)).",
            Decimal("0"), None,
            {"type": "set_min_stock", "items": [{"product_id": i["product_id"], "min_stock": i["min_stock"]} for i in missing_min]},
            {"itens": missing_min},
        ))
    return out


# ------------------------------------------------------------------ fiado
def credit_insights(db: Session, store: Store, today: date) -> list[dict]:
    out: list[dict] = []
    rows = db.execute(
        select(
            Customer.id, Customer.name, Customer.phone, Customer.credit_limit,
            func.sum(Credit.amount - Credit.paid_amount), func.min(Credit.created_at),
        )
        .join(Credit, Credit.customer_id == Customer.id)
        .where(Customer.store_id == store.id, Credit.status == CreditStatus.aberto)
        .group_by(Customer.id)
    ).all()
    total_open = Decimal("0")
    overdue_total = Decimal("0")
    for cid, name, phone, limit, bal, oldest in rows:
        bal = money(bal)
        total_open += bal
        age = (today - oldest.date()).days
        if age < 30:
            continue
        overdue_total += bal
        over_limit = bal > limit
        sev = "alta" if age > 60 or bal >= 500 else "media"
        out.append(_ins(
            f"fiado:{cid}", "fiado", "fiado_atrasado", sev,
            f"{name} deve {brl(bal)} há {age} dias",
            f"Dívida mais antiga em aberto desde {oldest:%d/%m}."
            + (f" Saldo acima do limite de {brl(limit)}." if over_limit else "")
            + " Cobre agora e suspenda novas vendas fiado até regularizar; quanto mais antiga, menor a chance de receber.",
            bal, "a receber",
            {"type": "charge_customer", "customer_id": str(cid), "phone": phone, "amount": str(bal), "name": name},
            {"saldo": str(bal), "dias": age, "limite": str(limit)},
        ))
    # participação do fiado nas vendas
    start = today - timedelta(days=29)
    f = [Sale.store_id == store.id, Sale.status == SaleStatus.concluida, local_date(Sale.created_at, store.timezone) >= start]
    fiado, revenue = db.execute(
        select(
            func.coalesce(func.sum(SalePayment.amount).filter(SalePayment.method == PaymentMethod.fiado), 0),
            func.coalesce(func.sum(SalePayment.amount), 0),
        ).join(Sale, Sale.id == SalePayment.sale_id).where(*f)
    ).one()
    if revenue and Decimal(fiado) / Decimal(revenue) > Decimal("0.2"):
        out.append(_ins(
            "fiado:participacao", "fiado", "fiado_excessivo", "media",
            f"Fiado é {Decimal(fiado) / Decimal(revenue) * 100:.0f}% das vendas do mês",
            f"{brl(fiado)} vendidos a prazo nos últimos 30 dias; total em aberto {brl(total_open)}, dos quais {brl(overdue_total)} com mais de 30 dias. "
            f"Fiado alto financia o cliente com o seu capital de giro. Reduza limites e ofereça Pix como alternativa.",
            total_open, "em aberto", None, None,
        ))
    return out


# ------------------------------------------------------------------ caixa e equipe
def team_insights(db: Session, store: Store, today: date) -> list[dict]:
    out: list[dict] = []
    since = datetime.now(UTC) - timedelta(days=14)
    by_user: dict[uuid.UUID, list] = defaultdict(list)
    names = {u.id: u.name for u in db.scalars(select(User).where(User.store_id == store.id))}
    for s in db.scalars(
        select(CashSession).where(
            CashSession.store_id == store.id, CashSession.status == "fechado", CashSession.closed_at >= since
        )
    ):
        by_user[s.opened_by].append(s)
    for uid, sessions in by_user.items():
        bad = [s for s in sessions if abs(s.difference or 0) > Decimal("2")]
        net = sum((s.difference or Decimal("0") for s in sessions), Decimal("0"))
        abs_total = sum((abs(s.difference or 0) for s in bad), Decimal("0"))
        if len(bad) >= 2 or abs_total >= 50:
            short = net < 0
            out.append(_ins(
                f"caixa:{uid}", "caixa", "diferenca_caixa", "alta" if short and abs_total >= 50 else "media",
                f"Diferenças recorrentes no caixa de {names.get(uid, 'operador')}",
                f"{len(bad)} de {len(sessions)} fechamentos nos últimos 14 dias com diferença acima de R$ 2,00; "
                f"saldo líquido {brl(net)} ({'falta' if short else 'sobra'}). "
                f"Revise sangrias e trocos, confira a contagem junto com o operador e acompanhe os próximos turnos.",
                abs(net), "diferença acumulada", None,
                {"fechamentos": [{"data": f"{s.closed_at:%d/%m %H:%M}", "diferenca": str(s.difference)} for s in bad]},
            ))

    start = today - timedelta(days=29)
    stats = analytics.summary(db, store.id, None, start, today, store.timezone)["by_operator"]
    total_sales = sum(o["count"] + o["cancelled"] for o in stats)
    total_cancel = sum(o["cancelled"] for o in stats)
    avg_cancel = total_cancel / total_sales if total_sales else 0
    total_rev = sum((o["revenue"] for o in stats), Decimal("0"))
    total_disc = sum((o["discounts"] for o in stats), Decimal("0"))
    avg_disc = total_disc / (total_rev + total_disc) if total_rev else Decimal("0")
    for o in stats:
        n = o["count"] + o["cancelled"]
        if n >= 20 and o["cancelled"] >= 3:
            rate = o["cancelled"] / n
            if rate > max(2 * avg_cancel, 0.03):
                out.append(_ins(
                    f"cancel:{o['user_id']}", "equipe", "cancelamentos", "media",
                    f"{o['name']}: {rate * 100:.1f}% das vendas canceladas",
                    f"Média da loja: {avg_cancel * 100:.1f}%. Cancelamento acima do padrão pode ser erro operacional "
                    f"ou desvio. Confira os cancelamentos na tela de Vendas e os motivos registrados.",
                    Decimal("0"), None, None, {"cancelamentos": o["cancelled"], "vendas": n},
                ))
        gross = o["revenue"] + o["discounts"]
        if gross > 0 and o["count"] >= 20:
            rate_d = o["discounts"] / gross
            if rate_d > max(2 * avg_disc, Decimal("0.03")):
                out.append(_ins(
                    f"desconto:{o['user_id']}", "equipe", "descontos", "media",
                    f"{o['name']} concedeu {brl(o['discounts'])} em descontos",
                    f"{rate_d * 100:.1f}% do valor de tabela, contra {avg_disc * 100:.1f}% na média da loja (30 dias). "
                    f"Defina uma política clara de desconto e quem pode autorizar.",
                    o["discounts"], "descontos no mês", None, None,
                ))
    return out


# ------------------------------------------------------------------ vendas
def sales_insights(db: Session, store: Store, products: list[Product], today: date) -> list[dict]:
    out: list[dict] = []
    cur = analytics.kpis(db, store.id, None, today - timedelta(days=6), today, store.timezone)
    prev = analytics.kpis(db, store.id, None, today - timedelta(days=13), today - timedelta(days=7), store.timezone)
    week = today.isocalendar()
    if prev["revenue"] > 0:
        drop = (cur["revenue"] - prev["revenue"]) / prev["revenue"]
        if drop < Decimal("-0.15"):
            cause = []
            if prev["sales_count"] and cur["sales_count"] < prev["sales_count"] * Decimal("0.9"):
                cause.append(f"menos clientes ({cur['sales_count']} vs {prev['sales_count']} vendas)")
            if prev["avg_ticket"] and cur["avg_ticket"] < prev["avg_ticket"] * Decimal("0.9"):
                cause.append(f"ticket menor ({brl(cur['avg_ticket'])} vs {brl(prev['avg_ticket'])})")
            out.append(_ins(
                f"queda:{week[0]}-{week[1]}", "vendas", "queda_faturamento", "alta" if drop < Decimal("-0.3") else "media",
                f"Faturamento caiu {abs(drop) * 100:.0f}% na última semana",
                f"{brl(cur['revenue'])} nos últimos 7 dias contra {brl(prev['revenue'])} nos 7 anteriores. "
                + (("Causa principal: " + " e ".join(cause) + ". ") if cause else "")
                + "Verifique rupturas de itens campeões, mudanças de preço e movimento da concorrência.",
                prev["revenue"] - cur["revenue"], "faturamento a menos", None,
                {"atual": str(cur["revenue"]), "anterior": str(prev["revenue"])},
            ))

    vel = analytics.product_velocity(db, store.id, None, today, store.timezone)
    pmap = {p.id: p for p in products}
    declining = []
    for pid, v in vel.items():
        if v["qty_prev_7d"] >= 10 and v["qty_7d"] < v["qty_prev_7d"] * Decimal("0.5") and pid in pmap:
            declining.append((pmap[pid], v))
    if declining:
        declining.sort(key=lambda x: x[1]["qty_prev_7d"] - x[1]["qty_7d"], reverse=True)
        lst = "; ".join(f"{p.name} ({fmt_qty(v['qty_prev_7d'])} → {fmt_qty(v['qty_7d'])})" for p, v in declining[:5])
        out.append(_ins(
            f"declinio:{week[0]}-{week[1]}", "vendas", "produtos_em_queda", "media",
            f"{len(declining)} produto(s) com vendas pela metade",
            f"Comparando os últimos 7 dias com a semana anterior: {lst}. "
            f"Se houver estoque, a causa costuma ser preço, exposição na gôndola ou concorrência.",
            Decimal("0"), None, None, None,
        ))

    # Concentração de horário/dia: orienta escala e ações promocionais
    s = analytics.summary(db, store.id, None, today - timedelta(days=27), today, store.timezone)
    if s["by_hour"] and s["period"]["revenue"] > 0 and len(s["by_weekday"]) >= 5:
        top = sorted(s["by_hour"], key=lambda x: x["revenue"], reverse=True)[:2]
        share = sum((h["revenue"] for h in top), Decimal("0")) / s["period"]["revenue"] * 100
        weak = min(s["by_weekday"], key=lambda x: x["revenue"])
        strong = max(s["by_weekday"], key=lambda x: x["revenue"])
        names = {1: "segunda", 2: "terça", 3: "quarta", 4: "quinta", 5: "sexta", 6: "sábado", 7: "domingo"}
        if share >= 25:
            out.append(_ins(
                f"pico:{week[0]}-{week[1]}", "vendas", "horario_pico", "baixa",
                f"{share:.0f}% do faturamento sai em 2 horários",
                f"Picos às {top[0]['hour']}h e {top[1]['hour']}h. Garanta caixa extra e reposição de gôndola antes desses horários. "
                f"{names[weak['weekday']].capitalize()} é o dia mais fraco ({brl(weak['revenue'])} em 4 semanas, contra {brl(strong['revenue'])} na {names[strong['weekday']]}): "
                f"bom dia para ofertas de giro rápido.",
                Decimal("0"), None, None, None,
            ))
    return out


# ------------------------------------------------------------------ orquestração
def compute(db: Session, store: Store) -> list[dict]:
    today = store_today(store.timezone)
    products = list(db.scalars(select(Product).where(Product.store_id == store.id, Product.active)))
    units = list(db.scalars(select(Unit).where(Unit.store_id == store.id, Unit.active, Unit.kind == "loja")))
    out: list[dict] = []
    for u in units:
        items = stock_insights(db, store, u, products, today)
        if len(units) > 1:
            for i in items:
                i["title"] = f"{i['title']} ({u.name})"
        out += items
    out += margin_insights(db, store, products, today)
    out += credit_insights(db, store, today)
    out += team_insights(db, store, today)
    out += sales_insights(db, store, products, today)
    return out


def refresh(db: Session, store: Store) -> dict:
    candidates = {c["fingerprint"]: c for c in compute(db, store)}
    now = datetime.now(UTC)
    existing = {i.fingerprint: i for i in db.scalars(select(Insight).where(Insight.store_id == store.id))}
    created = updated = resolved = 0
    for fp, c in candidates.items():
        ins = existing.get(fp)
        if ins is None:
            db.add(Insight(store_id=store.id, **c))
            created += 1
            continue
        if ins.status == InsightStatus.descartada and ins.resolved_at and ins.resolved_at > now - timedelta(days=7):
            continue
        if ins.status == InsightStatus.aplicada and ins.resolved_at and ins.resolved_at > now - timedelta(days=3):
            continue
        for k, v in c.items():
            setattr(ins, k, v)
        if ins.status != InsightStatus.nova:
            ins.status = InsightStatus.nova
            ins.resolved_at = None
            ins.resolved_by = None
        updated += 1
    for fp, ins in existing.items():
        if fp not in candidates and ins.status == InsightStatus.nova:
            ins.status = InsightStatus.resolvida
            ins.resolved_at = now
            resolved += 1
    db.flush()
    return {"created": created, "updated": updated, "resolved": resolved, "active": len(candidates)}


def active(db: Session, store_id, limit: int = 100) -> list[Insight]:
    rows = list(db.scalars(select(Insight).where(Insight.store_id == store_id, Insight.status == InsightStatus.nova)))
    rows.sort(key=lambda i: (SEV_ORDER.get(i.severity, 9), -float(i.impact_value)))
    return rows[:limit]


def serialize(i: Insight) -> dict:
    return {
        "id": str(i.id), "category": i.category, "kind": i.kind, "severity": i.severity,
        "title": i.title, "description": i.description, "impact_value": i.impact_value,
        "impact_label": i.impact_label, "action": i.action, "evidence": i.evidence,
        "status": i.status.value, "unit_id": str(i.unit_id) if i.unit_id else None,
        "created_at": i.created_at, "updated_at": i.updated_at,
    }
