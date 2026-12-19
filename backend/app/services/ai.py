"""AssessorIA: camada de IA generativa sobre o motor de diagnóstico.

- Briefing diário: resume e prioriza as recomendações abertas e os indicadores.
- Chat: responde perguntas de gestão consultando dados reais via ferramentas somente-leitura.
  Alterações (preço, compra, promoção) nunca são feitas pela IA; o usuário aplica na tela da AssessorIA.
Sem ANTHROPIC_API_KEY, o briefing usa um texto montado por regras e o chat fica indisponível.
Com ADVISOR_MODEL=fake, usa a IA simulada de fake_ai (testes sem chave e sem custo).
"""
import json
import logging
import uuid
from datetime import date, timedelta
from decimal import Decimal

import anthropic
from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..models import (
    AdvisorBriefing,
    CashSession,
    Credit,
    CreditStatus,
    Customer,
    Product,
    Sale,
    SaleItem,
    SaleStatus,
    Store,
    Unit,
    User,
)
from . import analytics, fake_ai, insights
from .insights import brl
from .money import money
from .stock import effective_price, stock_map
from .timeutil import local_date, store_today

log = logging.getLogger("assessora")

MAX_TOOL_ROUNDS = 8

SYSTEM_PROMPT = """Você é a AssessorIA do Caixa Certo: consultora de gestão de varejo para mercados e mercearias de bairro no Brasil.
O Caixa Certo registra a operação; você interpreta os dados, identifica oportunidades e recomenda decisões.

Como trabalhar:
- Baseie toda afirmação numérica em dados obtidos pelas ferramentas. Se o dado não existe, diga que não existe; não estime sem avisar.
- Priorize por impacto financeiro (R$) e urgência. Comece pela conclusão, depois a evidência, depois a ação.
- Recomende ações concretas e executáveis pelo dono da loja (quanto comprar, qual preço, quem cobrar, o que conferir).
- Quando a recomendação já existir no painel da AssessorIA, diga isso: o usuário pode aplicá-la de lá com um clique.
- Você não altera dados. Para mudanças, oriente o usuário a aplicar a recomendação ou editar na tela correspondente.
- Margem = (preço - custo) / preço. Lucro bruto usa o custo registrado no momento da venda.
- Seja direta e curta. Português do Brasil, valores em R$ com vírgula decimal.
- Formato da resposta (o app renderiza Markdown): comece com 1 frase de conclusão em **negrito**.
  Depois use blocos curtos com subtítulos `###` quando houver mais de um assunto; listas com no máximo 5 itens,
  cada item começando pelo objeto em **negrito** e terminando no valor em jogo. Para comparar itens ou períodos,
  use uma tabela Markdown pequena (até 4 colunas). Nada de parágrafos longos: no máximo 2 frases seguidas.
- Não dê orientação fiscal, tributária ou jurídica definitiva; indique procurar o contador quando o assunto for esse."""


def _strict(name: str, description: str, props: dict, required: list[str] | None = None) -> dict:
    return {
        "name": name,
        "description": description,
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": props,
            "required": required if required is not None else list(props.keys()),
            "additionalProperties": False,
        },
    }


TOOLS = [
    _strict(
        "consultar_indicadores",
        "Faturamento, lucro bruto real, margem, ticket médio, descontos, cancelamentos e comparação com o período anterior de mesmo tamanho; "
        "inclui quebra por dia, forma de pagamento, hora, dia da semana, categoria, produtos e operadores. Datas no formato AAAA-MM-DD, no fuso da loja.",
        {"data_inicio": {"type": "string", "format": "date"}, "data_fim": {"type": "string", "format": "date"}},
    ),
    _strict(
        "listar_recomendacoes",
        "Recomendações abertas do motor de diagnóstico, já ordenadas por urgência e impacto. Use categoria 'todas' para listar tudo.",
        {"categoria": {"type": "string", "enum": ["todas", "estoque", "margem", "fiado", "caixa", "equipe", "vendas"]}},
    ),
    _strict(
        "buscar_produtos",
        "Busca produtos por nome, marca, categoria ou código de barras. Retorna preço, custo, margem, estoque na unidade atual, estoque mínimo, validade e venda média diária (28 dias).",
        {"termo": {"type": "string", "description": "Texto de busca; vazio retorna os 30 mais vendidos"}},
    ),
    _strict(
        "vendas_do_produto",
        "Série diária de quantidade e faturamento de um produto nos últimos N dias (máx. 120).",
        {"produto_id": {"type": "string"}, "dias": {"type": "integer"}},
    ),
    _strict(
        "alertas_de_estoque",
        "Produtos zerados ou abaixo do estoque mínimo na unidade atual, com venda diária e cobertura em dias.",
        {},
    ),
    _strict(
        "fiado_em_aberto",
        "Clientes com fiado em aberto: saldo, limite, data da dívida mais antiga e telefone.",
        {},
    ),
    _strict(
        "fechamentos_de_caixa",
        "Fechamentos de caixa dos últimos N dias (máx. 60): operador, abertura, esperado, contado e diferença.",
        {"dias": {"type": "integer"}},
    ),
    _strict(
        "simular_preco",
        "Simula o efeito de um novo preço no volume e no lucro mensal de um produto usando elasticidade-preço constante. "
        "Elasticidade típica de mercearia: -0.5 (essenciais) a -2.0 (supérfluos com substitutos).",
        {"produto_id": {"type": "string"}, "novo_preco": {"type": "number"}, "elasticidade": {"type": "number"}},
    ),
]


def _jsonable(o):
    if isinstance(o, Decimal):
        return float(o)
    if isinstance(o, (date,)):
        return o.isoformat()
    if isinstance(o, uuid.UUID):
        return str(o)
    raise TypeError(type(o))


def _dump(o) -> str:
    return json.dumps(o, default=_jsonable, ensure_ascii=False)


class Tools:
    def __init__(self, db: Session, store: Store, unit: Unit):
        self.db, self.store, self.unit = db, store, unit
        self.today = store_today(store.timezone)

    def run(self, name: str, args: dict) -> str:
        fn = getattr(self, "t_" + name, None)
        if not fn:
            raise ValueError(f"Ferramenta desconhecida: {name}")
        return _dump(fn(**args))

    def t_consultar_indicadores(self, data_inicio: str, data_fim: str):
        start, end = date.fromisoformat(data_inicio), date.fromisoformat(data_fim)
        if end < start:
            start, end = end, start
        if (end - start).days > 366:
            raise ValueError("Período máximo de 366 dias")
        s = analytics.summary(self.db, self.store.id, None, start, end, self.store.timezone)
        s["top_products"] = s["top_products"][:10]
        if len(s["by_day"]) > 62:
            s["by_day"] = "omitido (período longo); peça um período menor para a série diária"
        return s

    def t_listar_recomendacoes(self, categoria: str):
        rows = insights.active(self.db, self.store.id, limit=40)
        if categoria != "todas":
            rows = [r for r in rows if r.category == categoria]
        return [
            {k: v for k, v in insights.serialize(r).items() if k in ("id", "category", "severity", "title", "description", "impact_value", "impact_label")}
            for r in rows
        ]

    def _product_rows(self, products: list[Product]):
        vel = analytics.product_velocity(self.db, self.store.id, self.unit.id, self.today, self.store.timezone)
        stocks = stock_map(self.db, self.unit.id, [p.id for p in products])
        out = []
        for p in products:
            price = effective_price(p, self.today)
            daily = vel[p.id]["daily"] if p.id in vel else Decimal("0")
            out.append({
                "id": str(p.id), "nome": p.name, "marca": p.brand, "categoria": p.category, "unidade": p.measure,
                "preco": p.price, "preco_vigente": price, "custo": p.cost,
                "margem_pct": round(float((price - p.cost) / price * 100), 1) if price > 0 else None,
                "estoque": stocks.get(p.id, Decimal("0")), "estoque_minimo": p.min_stock,
                "validade": p.expiry_date, "venda_media_dia": round(float(daily), 2),
                "fornecedor": p.supplier.name if p.supplier else None, "ativo": p.active,
            })
        return out

    def t_buscar_produtos(self, termo: str):
        q = select(Product).where(Product.store_id == self.store.id)
        termo = termo.strip()
        if termo:
            like = f"%{termo}%"
            q = q.where(or_(Product.name.ilike(like), Product.brand.ilike(like), Product.category.ilike(like), Product.barcode == termo))
            products = list(self.db.scalars(q.limit(30)))
        else:
            vel = analytics.product_velocity(self.db, self.store.id, self.unit.id, self.today, self.store.timezone)
            top = sorted(vel.items(), key=lambda kv: kv[1]["revenue_window"], reverse=True)[:30]
            ids = [k for k, _ in top]
            products = list(self.db.scalars(q.where(Product.id.in_(ids))))
        return self._product_rows(products)

    def t_vendas_do_produto(self, produto_id: str, dias: int):
        dias = max(1, min(int(dias), 120))
        pid = uuid.UUID(produto_id)
        p = self.db.get(Product, pid)
        if not p or p.store_id != self.store.id:
            raise ValueError("Produto não encontrado")
        start = self.today - timedelta(days=dias - 1)
        d = local_date(Sale.created_at, self.store.timezone)
        rows = self.db.execute(
            select(d, func.sum(SaleItem.quantity), func.sum(SaleItem.total))
            .join(Sale, Sale.id == SaleItem.sale_id)
            .where(Sale.store_id == self.store.id, Sale.status == SaleStatus.concluida, SaleItem.product_id == pid, d >= start)
            .group_by(d).order_by(d)
        )
        return {"produto": p.name, "serie": [{"data": r[0], "quantidade": r[1], "faturamento": r[2]} for r in rows]}

    def t_alertas_de_estoque(self):
        products = list(self.db.scalars(select(Product).where(Product.store_id == self.store.id, Product.active)))
        rows = self._product_rows(products)
        alerts = []
        for r in rows:
            if r["estoque"] <= 0 or (r["estoque_minimo"] and r["estoque"] < r["estoque_minimo"]):
                r["cobertura_dias"] = round(float(r["estoque"]) / r["venda_media_dia"], 1) if r["venda_media_dia"] else None
                alerts.append(r)
        alerts.sort(key=lambda r: r["venda_media_dia"], reverse=True)
        return alerts[:60]

    def t_fiado_em_aberto(self):
        rows = self.db.execute(
            select(Customer.name, Customer.phone, Customer.credit_limit, func.sum(Credit.amount - Credit.paid_amount), func.min(Credit.created_at))
            .join(Credit, Credit.customer_id == Customer.id)
            .where(Customer.store_id == self.store.id, Credit.status == CreditStatus.aberto)
            .group_by(Customer.id).order_by(func.sum(Credit.amount - Credit.paid_amount).desc())
        )
        return [
            {"cliente": n, "telefone": ph, "limite": lim, "saldo": money(bal), "divida_mais_antiga": old.date(), "dias": (self.today - old.date()).days}
            for n, ph, lim, bal, old in rows
        ]

    def t_fechamentos_de_caixa(self, dias: int):
        dias = max(1, min(int(dias), 60))
        names = {u.id: u.name for u in self.db.scalars(select(User).where(User.store_id == self.store.id))}
        rows = self.db.scalars(
            select(CashSession)
            .where(CashSession.store_id == self.store.id, CashSession.status == "fechado",
                   local_date(CashSession.closed_at, self.store.timezone) >= self.today - timedelta(days=dias - 1))
            .order_by(CashSession.closed_at.desc())
        )
        return [
            {"operador": names.get(s.opened_by), "fechado_em": s.closed_at.isoformat(), "abertura": s.opening_amount,
             "esperado": s.expected_amount, "contado": s.counted_amount, "diferenca": s.difference}
            for s in rows
        ]

    def t_simular_preco(self, produto_id: str, novo_preco: float, elasticidade: float):
        p = self.db.get(Product, uuid.UUID(produto_id))
        if not p or p.store_id != self.store.id:
            raise ValueError("Produto não encontrado")
        if novo_preco <= 0:
            raise ValueError("Preço deve ser positivo")
        e = max(-5.0, min(float(elasticidade), 0.0))
        vel = analytics.product_velocity(self.db, self.store.id, None, self.today, self.store.timezone)
        daily = float(vel[p.id]["daily"]) if p.id in vel else 0.0
        price = float(effective_price(p, self.today))
        cost = float(p.cost)
        if price <= 0:
            raise ValueError("Produto sem preço atual")
        new_daily = daily * (novo_preco / price) ** e
        cur_profit = daily * 30 * (price - cost)
        new_profit = new_daily * 30 * (novo_preco - cost)
        return {
            "produto": p.name, "preco_atual": price, "novo_preco": novo_preco, "custo": cost, "elasticidade": e,
            "volume_mes_atual": round(daily * 30, 1), "volume_mes_estimado": round(new_daily * 30, 1),
            "lucro_mes_atual": round(cur_profit, 2), "lucro_mes_estimado": round(new_profit, 2),
            "variacao_lucro": round(new_profit - cur_profit, 2),
            "observacao": "Estimativa por elasticidade constante; valide com um teste de 2 semanas.",
        }


# ------------------------------------------------------------------ cliente Claude
def fake_mode() -> bool:
    return get_settings().advisor_model.strip().lower() == fake_ai.FAKE_MODEL


def ai_enabled() -> bool:
    return fake_mode() or bool(get_settings().anthropic_api_key)


def _client() -> anthropic.Anthropic | None:
    if fake_mode():
        return None
    return anthropic.Anthropic(api_key=get_settings().anthropic_api_key, timeout=120.0)


def _create(client: anthropic.Anthropic | None, **kw):
    if fake_mode():
        return fake_ai.create(**kw)
    s = get_settings()
    extra = {}
    if s.advisor_fallbacks:
        # Em recusa por política de segurança, a API refaz o pedido em um modelo de fallback.
        extra = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
    return client.beta.messages.create(
        model=s.advisor_model,
        max_tokens=16000,
        output_config={"effort": s.advisor_effort},
        **extra,
        **kw,
    )


def _api_error(e: Exception) -> HTTPException:
    if isinstance(e, anthropic.AuthenticationError):
        msg = "Chave da API da Anthropic inválida. Verifique ANTHROPIC_API_KEY."
    elif isinstance(e, anthropic.PermissionDeniedError):
        msg = "A chave da API não tem permissão para este modelo."
    elif isinstance(e, anthropic.NotFoundError):
        msg = "Modelo não encontrado. Verifique ADVISOR_MODEL."
    elif isinstance(e, anthropic.RateLimitError):
        msg = "Limite de uso da API atingido. Tente novamente em instantes."
    elif isinstance(e, anthropic.APIStatusError):
        msg = f"Erro da API de IA ({e.status_code})."
    elif isinstance(e, anthropic.APIConnectionError):
        msg = "Sem conexão com a API de IA."
    else:
        msg = "Falha na IA."
    log.warning("Erro na API Anthropic: %s", e)
    return HTTPException(status.HTTP_502_BAD_GATEWAY, msg)


def _text(content) -> str:
    return "\n".join(b.text for b in content if getattr(b, "type", None) == "text").strip()


def _block_dict(b) -> dict:
    return b.model_dump(mode="json", exclude_none=True)


# ------------------------------------------------------------------ briefing
def _rules_briefing(store: Store, k1: dict, k7: dict, k_prev7: dict, recs: list) -> str:
    """Diagnóstico curto. Números e prioridades o app mostra em blocos (summary + cartões)."""
    rev7, prev7 = Decimal(k7["revenue"]), Decimal(k_prev7["revenue"])
    if prev7 > 0:
        d = (rev7 - prev7) / prev7 * 100
        trend = f"faturamento da semana {'subiu' if d >= 0 else 'caiu'} {abs(d):.0f}% sobre a anterior"
    else:
        trend = "sem semana anterior para comparar"
    urgent = [r for r in recs if r.severity == "alta"]
    if urgent:
        total = sum((Decimal(r.impact_value or 0) for r in urgent), Decimal("0"))
        focus = f"**{len(urgent)} {'ponto urgente' if len(urgent) == 1 else 'pontos urgentes'}** somam {brl(total)} em jogo; comece por eles."
    elif recs:
        focus = "Nada urgente; há oportunidades abertas para revisar."
    else:
        focus = "Nenhuma recomendação aberta. Operação sob controle."
    return f"Bom dia! O {trend}. {focus}"


def briefing_summary(db: Session, store: Store) -> dict:
    """Números do briefing em formato estruturado (calculados na hora, não guardados)."""
    today = store_today(store.timezone)
    y = today - timedelta(days=1)
    k1 = analytics.kpis(db, store.id, None, y, y, store.timezone)
    k7 = analytics.kpis(db, store.id, None, today - timedelta(days=7), y, store.timezone)
    k_prev7 = analytics.kpis(db, store.id, None, today - timedelta(days=14), today - timedelta(days=8), store.timezone)
    recs = insights.active(db, store.id, limit=500)
    pick = lambda k: {key: k[key] for key in ("revenue", "sales_count", "gross_profit", "margin_pct", "avg_ticket")}
    return {
        "yesterday": pick(k1),
        "last_7": pick(k7),
        "prev_7": pick(k_prev7),
        "insights": {
            "total": len(recs),
            "alta": sum(1 for r in recs if r.severity == "alta"),
            "impact": sum((Decimal(r.impact_value or 0) for r in recs), Decimal("0")),
        },
    }


def briefing(db: Session, store: Store, force: bool = False) -> AdvisorBriefing:
    today = store_today(store.timezone)
    existing = db.scalars(
        select(AdvisorBriefing).where(AdvisorBriefing.store_id == store.id, AdvisorBriefing.day == today)
        .order_by(AdvisorBriefing.created_at.desc())
    ).first()
    if existing and not force and existing.generated_by == ("simulado" if fake_mode() else "ia"):
        return existing

    y = today - timedelta(days=1)
    k1 = analytics.kpis(db, store.id, None, y, y, store.timezone)
    k7 = analytics.kpis(db, store.id, None, today - timedelta(days=7), y, store.timezone)
    k_prev7 = analytics.kpis(db, store.id, None, today - timedelta(days=14), today - timedelta(days=8), store.timezone)
    recs = insights.active(db, store.id, limit=500)  # contagem de urgentes sobre todas; a IA recebe as 15 primeiras

    content, by = _rules_briefing(store, k1, k7, k_prev7, recs), "regras"
    if ai_enabled():
        payload = {
            "loja": store.name, "hoje": today, "ontem": k1, "ultimos_7_dias": k7, "7_dias_anteriores": k_prev7,
            "recomendacoes_abertas": [
                {k: v for k, v in insights.serialize(r).items() if k in ("category", "severity", "title", "description", "impact_value", "impact_label")}
                for r in recs[:15]
            ],
        }
        try:
            resp = _create(
                _client(),
                system=SYSTEM_PROMPT,
                messages=[{
                    "role": "user",
                    "content": "Escreva o briefing de abertura do dia para o dono da loja, com base nos dados abaixo.\n"
                    "O app já mostra os números (ontem, 7 dias) e a lista de recomendações em cartões: NÃO repita esses números nem liste as recomendações.\n"
                    "Escreva só a leitura do dia: 1 frase de diagnóstico em **negrito**; depois até 3 tópicos curtos (\"- **Assunto:** ação concreta\"), "
                    "conectando causas e o que fazer primeiro; termine com 1 ponto positivo em itálico, se houver. Máximo de 90 palavras.\n\n"
                    f"<dados>{_dump(payload)}</dados>",
                }],
            )
            if resp.stop_reason != "refusal":
                txt = _text(resp.content)
                if txt:
                    content, by = txt, ("simulado" if fake_mode() else "ia")
        except anthropic.APIError as e:
            log.warning("Briefing por IA falhou, usando regras: %s", e)

    if existing and existing.generated_by == by and not force:
        # Texto por regras é barato: mantém o registro do dia, mas com os números atuais.
        if existing.content != content:
            existing.content = content
            db.flush()
        return existing
    b = AdvisorBriefing(store_id=store.id, day=today, content=content, generated_by=by)
    db.add(b)
    db.flush()
    return b


# ------------------------------------------------------------------ chat
def chat(db: Session, store: Store, unit: Unit, history: list, user_message: str) -> tuple[list, str]:
    if not ai_enabled():
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "Chat da AssessorIA desativado: configure ANTHROPIC_API_KEY no arquivo .env e reinicie.",
        )
    tools = Tools(db, store, unit)
    client = _client()
    messages = list(history)
    context = f"[Contexto: loja {store.name}; unidade {unit.name}; hoje {tools.today.isoformat()}]"
    messages.append({"role": "user", "content": f"{context}\n\n{user_message}"})

    for _ in range(MAX_TOOL_ROUNDS):
        try:
            resp = _create(client, system=SYSTEM_PROMPT, tools=TOOLS, messages=messages)
        except anthropic.APIError as e:
            raise _api_error(e) from e

        messages.append({"role": "assistant", "content": [_block_dict(b) for b in resp.content]})

        if resp.stop_reason == "refusal":
            return messages, "Não posso ajudar com esse pedido. Reformule a pergunta focando na gestão da loja."
        if resp.stop_reason == "max_tokens":
            return messages, (_text(resp.content) + "\n\n_(resposta interrompida por tamanho)_").strip()
        if resp.stop_reason != "tool_use":
            return messages, _text(resp.content) or "(sem resposta)"

        results = []
        for b in resp.content:
            if b.type != "tool_use":
                continue
            try:
                with db.begin_nested():  # savepoint: erro de consulta não contamina a sessão
                    out = tools.run(b.name, dict(b.input))
                results.append({"type": "tool_result", "tool_use_id": b.id, "content": out})
            except Exception as e:  # noqa: BLE001 - erro vira resultado para o modelo corrigir a chamada
                results.append({"type": "tool_result", "tool_use_id": b.id, "content": f"Erro: {e}", "is_error": True})
        messages.append({"role": "user", "content": results})

    return messages, "Não consegui concluir a análise dentro do limite de consultas. Tente uma pergunta mais específica."


def display_messages(messages: list) -> list[dict]:
    """Converte o histórico da API em mensagens legíveis para a interface."""
    out = []
    for m in messages:
        c = m["content"]
        if m["role"] == "user":
            if isinstance(c, str):
                text = c.split("]\n\n", 1)[1] if c.startswith("[Contexto:") and "]\n\n" in c else c
                out.append({"role": "user", "text": text})
            continue
        if m["role"] == "assistant":
            text = "\n".join(b.get("text", "") for b in c if b.get("type") == "text").strip()
            tools_used = [b.get("name") for b in c if b.get("type") == "tool_use"]
            if text or tools_used:
                if out and out[-1]["role"] == "assistant":
                    if text:
                        out[-1]["text"] = (out[-1]["text"] + "\n\n" + text).strip()
                    out[-1]["tools"] += tools_used
                else:
                    out.append({"role": "assistant", "text": text, "tools": tools_used})
    return out
