"""IA simulada para testes (ADVISOR_MODEL=fake): nenhuma chamada externa, custo zero.

Imita a API de mensagens o suficiente para o fluxo real rodar de ponta a ponta:
o chat escolhe ferramentas por palavras-chave, as ferramentas consultam o banco de verdade
e a resposta é montada a partir dos resultados, em Markdown. O texto não é "inteligente";
serve para testar telas, formatação, histórico e permissões sem chave nem gasto.
"""
import json
import re
import unicodedata
import uuid
from datetime import date, timedelta

FAKE_MODEL = "fake"
NOTE = "_Resposta simulada (modo de teste, sem IA)._"

LABELS = {
    "revenue": "Faturamento", "gross_profit": "Lucro bruto", "profit": "Lucro", "margin_pct": "Margem",
    "sales_count": "Vendas", "count": "Vendas", "avg_ticket": "Ticket médio", "discounts": "Descontos",
    "cancelled_count": "Cancelamentos", "cancelled_value": "Valor cancelado", "name": "Produto", "quantity": "Qtd.",
    "nome": "Produto", "preco": "Preço", "estoque": "Estoque", "estoque_minimo": "Mínimo",
    "venda_media_dia": "Venda/dia", "cobertura_dias": "Cobertura (dias)", "cliente": "Cliente", "saldo": "Saldo",
    "dias": "Dias em aberto", "telefone": "Telefone", "operador": "Operador", "esperado": "Esperado",
    "contado": "Contado", "diferenca": "Diferença", "title": "Recomendação", "severity": "Urgência",
    "impact_label": "Impacto",
}
MONEY = {"revenue", "gross_profit", "profit", "avg_ticket", "discounts", "cancelled_value", "preco", "custo",
         "saldo", "limite", "esperado", "contado", "diferenca", "abertura", "amount", "impact_value"}
TOOL_TITLES = {
    "consultar_indicadores": "Indicadores dos últimos 7 dias",
    "listar_recomendacoes": "Recomendações abertas",
    "buscar_produtos": "Produtos mais vendidos",
    "alertas_de_estoque": "Alertas de estoque",
    "fiado_em_aberto": "Fiado em aberto",
    "fechamentos_de_caixa": "Fechamentos de caixa (7 dias)",
}
COLUMNS = {
    "listar_recomendacoes": ["title", "severity", "impact_label"],
    "buscar_produtos": ["nome", "preco", "estoque", "venda_media_dia"],
    "alertas_de_estoque": ["nome", "estoque", "estoque_minimo", "cobertura_dias"],
    "fiado_em_aberto": ["cliente", "saldo", "dias"],
    "fechamentos_de_caixa": ["operador", "esperado", "contado", "diferenca"],
    "top_products": ["name", "quantity", "revenue", "margin_pct"],
}
KPIS = ["revenue", "gross_profit", "margin_pct", "sales_count", "avg_ticket"]


class _Obj:
    def __init__(self, **kw):
        self.__dict__.update(kw)

    def model_dump(self, mode=None, exclude_none=False):
        return {k: v for k, v in self.__dict__.items() if not (exclude_none and v is None)}


def _text_block(text: str) -> _Obj:
    return _Obj(type="text", text=text)


def _norm(s: str) -> str:
    return unicodedata.normalize("NFKD", s.lower()).encode("ascii", "ignore").decode()


def _num(v, key: str = "") -> str:
    if v is None:
        return "—"
    if isinstance(v, bool):
        return "sim" if v else "não"
    if isinstance(v, (int, float)):
        if key in MONEY:
            s = f"{float(v):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
            return f"R$ {s}"
        if isinstance(v, int) or float(v).is_integer():
            return f"{int(v):,}".replace(",", ".")
        s = f"{v:,.1f}".replace(",", "X").replace(".", ",").replace("X", ".")
        return f"{s}%" if "pct" in key else s
    return str(v)


def _label(k: str) -> str:
    return LABELS.get(k, k.replace("_", " ").capitalize())


def _table(rows: list[dict], cols: list[str] | None = None, limit: int = 5) -> str:
    rows = [r for r in rows if isinstance(r, dict)][:limit]
    if not rows:
        return ""
    cols = [c for c in (cols or []) if c in rows[0]] or [
        k for k, v in rows[0].items() if not isinstance(v, (dict, list)) and k != "id" and not k.endswith("_id")
    ][:4]
    head = "| " + " | ".join(_label(c) for c in cols) + " |\n|" + "---|" * len(cols)
    body = "\n".join("| " + " | ".join(_num(r.get(c), c) for c in cols) + " |" for r in rows)
    return f"{head}\n{body}"


def _render(name: str, raw: str, is_error: bool) -> str:
    title = f"### {TOOL_TITLES.get(name, name)}"
    if is_error:
        return f"{title}\nNão consegui consultar: {raw}"
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return f"{title}\n{raw}"
    if isinstance(data, list):
        if not data:
            return f"{title}\nNada encontrado."
        extra = f"\n\n{len(data)} itens no total." if len(data) > 5 else ""
        return f"{title}\n\n{_table(data, COLUMNS.get(name))}{extra}"
    if isinstance(data, dict) and isinstance(data.get("period"), dict):  # indicadores
        period, deltas = data["period"], data.get("deltas") or {}
        lines = []
        for k in KPIS:
            if k in period:
                d = deltas.get(k)
                trend = f" ({'+' if d >= 0 else '−'}{_num(abs(d))}% vs. período anterior)" if isinstance(d, (int, float)) else ""
                lines.append(f"- **{_label(k)}:** {_num(period[k], k)}{trend}")
        top = data.get("top_products")
        if isinstance(top, list) and top:
            lines += ["", "**Mais vendidos**", "", _table(top, COLUMNS["top_products"])]
        return "\n".join([title, *lines])
    if isinstance(data, dict):
        lines = [f"- **{_label(k)}:** {_num(v, k)}" for k, v in data.items() if not isinstance(v, (dict, list))][:6]
        return "\n".join([title, *lines])
    return f"{title}\n{_num(data)}"


def _pick_tools(question: str, today: date) -> list[tuple[str, dict]]:
    if question.startswith("[Contexto:") and "]\n\n" in question:  # ignora nome da loja etc.
        question = question.split("]\n\n", 1)[1]
    q = _norm(question)
    week = {"data_inicio": (today - timedelta(days=7)).isoformat(), "data_fim": (today - timedelta(days=1)).isoformat()}
    rules = [
        (("estoque", "acaba", "ruptura", "repor", "falta"), ("alertas_de_estoque", {})),
        (("fiado", "devend", "divida", "cobr"), ("fiado_em_aberto", {})),
        (("caixa", "fechamento", "diferenca", "sangria"), ("fechamentos_de_caixa", {"dias": 7})),
        (("recomend", "prioridade", "urgente", "fazer"), ("listar_recomendacoes", {"categoria": "todas"})),
        (("produto", "preco", "margem", "mais vend"), ("buscar_produtos", {"termo": ""})),
        (("vend", "fatur", "lucro", "ontem", "semana", "mes", "ticket"), ("consultar_indicadores", week)),
    ]
    picked = [tool for words, tool in rules if any(re.search(r"\b" + re.escape(w), q) for w in words)]
    return picked[:3] or [("consultar_indicadores", week), ("listar_recomendacoes", {"categoria": "todas"})]


def _today_from(text: str) -> date:
    m = re.search(r"hoje (\d{4}-\d{2}-\d{2})", text)
    return date.fromisoformat(m.group(1)) if m else date.today()


def _briefing(prompt: str) -> str:
    m = re.search(r"<dados>(.*)</dados>", prompt, re.S)
    data = json.loads(m.group(1)) if m else {}
    recs = data.get("recomendacoes_abertas", [])
    urgent = [r for r in recs if r.get("severity") == "alta"]
    lines = [f"**Dia de testes: {len(urgent)} pontos urgentes em aberto.**" if urgent else "**Dia de testes: nada urgente em aberto.**"]
    lines += [f"- **{r.get('title', 'Recomendação')}:** {r.get('impact_label') or 'veja os detalhes no cartão'}" for r in recs[:3]]
    lines += ["", NOTE]
    return "\n".join(lines)


def create(*, messages: list, tools: list | None = None, **_) -> _Obj:
    """Substitui `client.beta.messages.create` no modo de teste."""
    last = messages[-1]
    content = last["content"]

    if not tools:  # briefing
        prompt = content if isinstance(content, str) else ""
        return _Obj(content=[_text_block(_briefing(prompt))], stop_reason="end_turn")

    if isinstance(content, str):  # pergunta nova: escolhe as ferramentas
        blocks = [_Obj(type="tool_use", id=f"toolu_fake_{uuid.uuid4().hex[:12]}", name=n, input=a)
                  for n, a in _pick_tools(content, _today_from(content))]
        return _Obj(content=blocks, stop_reason="tool_use")

    # resultados das ferramentas: monta a resposta
    calls = {b["id"]: b["name"] for b in messages[-2]["content"] if b.get("type") == "tool_use"}
    parts = ["**Aqui está o que encontrei nos dados da loja.**"]
    for r in content:
        if r.get("type") == "tool_result":
            parts.append(_render(calls.get(r["tool_use_id"], "consulta"), r.get("content", ""), bool(r.get("is_error"))))
    parts.append(NOTE)
    return _Obj(content=[_text_block("\n\n".join(parts))], stop_reason="end_turn")
