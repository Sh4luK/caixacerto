"""Nota de venda em PDF A4 (layout inspirado em nota fiscal, sem valor fiscal).

Desenhada direto no canvas para que a tabela de itens ocupe a folha inteira e o
rodapé (totais, pagamento, assinatura) fique sempre no fim da última página.
Medidas em milímetros, a partir do topo da folha.
"""
import io
from datetime import datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from reportlab.lib.colors import HexColor, white
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.utils import simpleSplit
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen.canvas import Canvas
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Credit, Customer, Product, Sale, SaleStatus, Store, Unit, User

PAGE_H = A4[1] / mm
LEFT, WIDTH = 10.0, 190.0
TOP, BOTTOM = 10.0, 284.0  # o número da página fica abaixo de BOTTOM
FOOTER_H = 79.0
HEAD_H = 7.0  # cabeçalho da tabela
BLANK_H = 6.5
LINE_H = 3.6

INK, GRAY, LINE, BAND, ZEBRA = (HexColor(c) for c in ("#17261c", "#5b6b60", "#9aa89f", "#1f4d33", "#f3f7f4"))
RED = HexColor("#b91c1c")

# título, largura, alinhamento
COLUMNS = [
    ("ITEM", 9, "c"), ("CÓDIGO", 27, "l"), ("DESCRIÇÃO DO PRODUTO", 56, "l"), ("NCM", 16, "c"), ("UN.", 9, "c"),
    ("QTD.", 15, "r"), ("PREÇO TAB.", 19, "r"), ("PREÇO VENDA", 19, "r"), ("TOTAL", 20, "r"),
]
PAYMENT = {"dinheiro": "Dinheiro", "pix": "Pix", "debito": "Cartão de débito", "credito": "Cartão de crédito", "fiado": "Fiado",
           "boleto": "Boleto"}


def _num(v: Decimal, places: int = 2) -> str:
    return f"{v:,.{places}f}".translate(str.maketrans(",.", ".,"))


def _brl(v: Decimal) -> str:
    return f"-R$ {_num(-v)}" if v < 0 else f"R$ {_num(v)}"


def _qty(v: Decimal) -> str:
    return _num(v, 3).rstrip("0").rstrip(",")


def _txt(v: object) -> str:
    """As fontes padrão do PDF só cobrem cp1252; emoji e afins viram '?'."""
    return " ".join(str(v or "").split()).encode("cp1252", "replace").decode("cp1252")


def _fit(text: str, font: str, size: float, width: float) -> str:
    if stringWidth(text, font, size) <= width * mm:
        return text
    while text and stringWidth(text + "…", font, size) > width * mm:
        text = text[:-1]
    return text.rstrip() + "…"


class _Page:
    """Canvas com origem no topo da folha e medidas em mm."""

    def __init__(self, buf: io.BytesIO, title: str, author: str):
        self.c = Canvas(buf, pagesize=A4)
        self.c.setTitle(title)
        self.c.setAuthor(author)

    def text(self, x, y, s, size=8.0, bold=False, align="l", color=INK, width=None):
        font = "Helvetica-Bold" if bold else "Helvetica"
        s = _txt(s)
        if width:
            s = _fit(s, font, size, width)
        self.c.setFont(font, size)
        self.c.setFillColor(color)
        draw = {"l": self.c.drawString, "r": self.c.drawRightString, "c": self.c.drawCentredString}[align]
        draw(x * mm, (PAGE_H - y) * mm, s)

    def rect(self, x, y, w, h, fill=None, stroke=True):
        self.c.setStrokeColor(LINE)
        self.c.setLineWidth(0.6)
        if fill:
            self.c.setFillColor(fill)
        self.c.rect(x * mm, (PAGE_H - y - h) * mm, w * mm, h * mm, fill=int(bool(fill)), stroke=int(stroke))

    def line(self, x1, y1, x2, y2):
        self.c.setStrokeColor(LINE)
        self.c.setLineWidth(0.4)
        self.c.line(x1 * mm, (PAGE_H - y1) * mm, x2 * mm, (PAGE_H - y2) * mm)

    def field(self, x, y, w, label, value, h=9.0, bold=False):
        """Quadro com rótulo pequeno em cima e valor embaixo, como nas notas fiscais."""
        self.rect(x, y, w, h)
        self.text(x + 1.5, y + 3, label, 5.5, color=GRAY)
        self.text(x + 1.5, y + 7.2, value or "-", 8.5, bold, width=w - 3)

    def band(self, y, title):
        self.rect(LEFT, y, WIDTH, 5, fill=BAND, stroke=False)
        self.text(LEFT + 2, y + 3.5, title, 7, True, color=white)


def _paginate(heights: list[float], first: float, other: float) -> list[list[int]]:
    """Distribui os itens; a última página sempre reserva FOOTER_H para o rodapé."""
    pages: list[list[int]] = [[]]
    room = first
    for i, h in enumerate(heights):
        if pages[-1] and h > room:
            pages.append([])
            room = other
        pages[-1].append(i)
        room -= h
    if room < FOOTER_H:
        # leva o último item junto, para a página final não ficar sem produtos
        pages.append([pages[-1].pop()] if len(pages[-1]) > 1 else [])
    return pages


def render(db: Session, store: Store, sale: Sale) -> bytes:
    tz = ZoneInfo(store.timezone)

    def local(v: datetime) -> str:
        return v.astimezone(tz).strftime("%d/%m/%Y %H:%M")

    unit = db.get(Unit, sale.unit_id)
    user = db.get(User, sale.user_id)
    customer = db.get(Customer, sale.customer_id) if sale.customer_id else None
    credit = db.scalar(select(Credit).where(Credit.sale_id == sale.id))
    items = list(sale.items)
    products = {p.id: p for p in db.scalars(select(Product).where(Product.id.in_({i.product_id for i in items})))}
    cancelled = sale.status == SaleStatus.cancelada

    buf = io.BytesIO()
    p = _Page(buf, f"Venda {sale.number}", _txt(store.name))

    names = [simpleSplit(_txt(i.name), "Helvetica", 8, (COLUMNS[2][1] - 3) * mm) or [""] for i in items]
    heights = [max(BLANK_H, len(n) * LINE_H + 2.9) for n in names]
    header_h, customer_h = 36.0, 25.0
    first_top = TOP + header_h + customer_h + 5
    other_top = TOP + header_h
    pages = _paginate(heights, BOTTOM - first_top - HEAD_H, BOTTOM - other_top - HEAD_H)

    def header():
        p.rect(LEFT, TOP, 112, 32)
        for k, part in enumerate(simpleSplit(_txt(store.name), "Helvetica-Bold", 13, 106 * mm)[:2]):
            p.text(LEFT + 3, TOP + 7 + k * 5, part, 13, True)
        lines = [
            f"{(store.doc_type or '').upper()}: {store.document}" if store.document else "",
            store.address or "",
            f"Telefone: {store.phone}" if store.phone else "",
            f"Unidade: {unit.name}" if unit else "",
        ]
        for k, part in enumerate(x for x in lines if x):
            p.text(LEFT + 3, TOP + 17 + k * 4, part, 8, color=GRAY, width=106)
        x = LEFT + 112
        p.rect(x, TOP, 78, 32)
        p.text(x + 39, TOP + 7, "NOTA DE VENDA", 13, True, "c")
        p.text(x + 39, TOP + 11.5, "Documento sem valor fiscal", 7.5, align="c", color=GRAY)
        p.field(x, TOP + 14, 39, "NÚMERO", f"{sale.number:06d}", bold=True)
        p.field(x + 39, TOP + 14, 39, "EMISSÃO", local(sale.created_at))
        p.field(x, TOP + 23, 39, "SITUAÇÃO", "CANCELADA" if cancelled else "CONCLUÍDA", bold=True)
        p.field(x + 39, TOP + 23, 39, "OPERADOR", user.name if user else "")

    def customer_box():
        y = TOP + header_h
        p.band(y, "CLIENTE")
        p.field(LEFT, y + 5, 125, "NOME", customer.name if customer else "Consumidor não identificado", bold=True)
        p.field(LEFT + 125, y + 5, 65, "CPF / CNPJ", customer.document if customer else "")
        p.field(LEFT, y + 14, 125, "ENDEREÇO", customer.address if customer else "")
        p.field(LEFT + 125, y + 14, 65, "TELEFONE", customer.phone if customer else "")

    def table(top, bottom, rows):
        p.rect(LEFT, top, WIDTH, HEAD_H, fill=BAND, stroke=False)
        y = top + HEAD_H
        zebra = False

        def background(h):
            nonlocal zebra
            if zebra:
                p.rect(LEFT, y, WIDTH, h, fill=ZEBRA, stroke=False)
            p.line(LEFT, y, LEFT + WIDTH, y)
            zebra = not zebra

        for i in rows:
            it, prod = items[i], products.get(items[i].product_id)
            background(heights[i])
            cells = [
                str(i + 1), (prod and (prod.barcode or prod.sku)) or "-", None, (prod and prod.ncm) or "-",
                (prod.measure if prod else "un").upper(), _qty(it.quantity), _num(it.list_price), _num(it.unit_price), _num(it.total),
            ]
            x = LEFT
            for (_, w, align), cell in zip(COLUMNS, cells, strict=True):
                if cell is None:
                    for k, part in enumerate(names[i]):
                        p.text(x + 1.5, y + 4.4 + k * LINE_H, part, 8)
                else:
                    at = {"l": x + 1.5, "c": x + w / 2, "r": x + w - 1.5}[align]
                    p.text(at, y + 4.4, cell, 7.5 if align != "r" else 8, cell is cells[-1], align, width=w - 2)
                x += w
            y += heights[i]
        # linhas em branco até o fim da área, para a folha sair preenchida
        blanks = int((bottom - y) / BLANK_H)
        h = (bottom - y) / max(blanks, 1)
        for _ in range(blanks):
            background(h)
            y += h
        x = LEFT
        for title, w, _ in COLUMNS:
            p.text(x + w / 2, top + 4.5, title, 6.5, True, "c", white)
            if x > LEFT:
                p.line(x, top + HEAD_H, x, bottom)
            x += w
        p.rect(LEFT, top, WIDTH, bottom - top)

    def footer():
        y = BOTTOM - FOOTER_H + 4
        p.band(y, "PAGAMENTO")
        p.text(LEFT + 98, y + 3.5, "TOTAIS", 7, True, color=white)
        top, box_h = y + 5, 35
        p.rect(LEFT, top, 95, box_h)
        p.rect(LEFT + 95, top, 95, box_h)

        pays = []
        for x in sale.payments:
            if x.method.value == "boleto" and sale.boletos:
                pays += [(f"Boleto {b.installment}/{b.installments} - vence {b.due_date.strftime('%d/%m/%Y')}", _brl(b.amount))
                         for b in sale.boletos]  # uma linha por parcela
            else:
                pays.append((PAYMENT[x.method.value], _brl(x.amount)))
        if sale.change_given > 0:
            pays.append(("Troco", _brl(sale.change_given)))
        if credit and credit.due_date:
            pays.append(("Vencimento do fiado", credit.due_date.strftime("%d/%m/%Y")))
        step = min(5.0, (box_h - 4) / max(len(pays), 1))
        size = 8.5 if step >= 4.4 else 7.0  # com muitas linhas a fonte diminui para caber no quadro
        for k, (label, value) in enumerate(pays):
            p.text(LEFT + 3, top + 2.8 + step * (k + 0.5), label, size)
            p.text(LEFT + 92, top + 2.8 + step * (k + 0.5), value, size, align="r")

        item_diff = sale.list_subtotal - sale.subtotal
        totals = [("Itens diferentes", str(len(items))), ("Produtos a preço de tabela", _brl(sale.list_subtotal))]
        if item_diff:
            totals.append(("Desconto nos itens" if item_diff > 0 else "Acréscimo nos itens", _brl(-item_diff)))
        totals.append(("Subtotal", _brl(sale.subtotal)))
        totals.append(("Desconto na venda", _brl(-sale.discount)))
        for k, (label, value) in enumerate(totals):
            p.text(LEFT + 98, top + 4.5 + k * 4.4, label, 8)
            p.text(LEFT + 187, top + 4.5 + k * 4.4, value, 8, align="r")
        p.rect(LEFT + 95, top + box_h - 10, 95, 10, fill=BAND)
        p.text(LEFT + 98, top + box_h - 3.5, "TOTAL DA VENDA", 10, True, color=white)
        p.text(LEFT + 187, top + box_h - 3.2, _brl(sale.total), 14, True, "r", white)

        y = top + box_h
        p.rect(LEFT, y, WIDTH, 17)
        p.text(LEFT + 1.5, y + 3, "OBSERVAÇÕES", 5.5, color=GRAY)
        notes = "Este documento é um comprovante de venda e não substitui a nota fiscal. Obrigado pela preferência!"
        p.text(LEFT + 1.5, y + 7.5, notes, 8)
        if cancelled:
            when = f" em {local(sale.cancelled_at)}" if sale.cancelled_at else ""
            reason = _txt(f"VENDA CANCELADA{when}. Motivo: {sale.cancel_reason or '-'}")
            for k, part in enumerate(simpleSplit(reason, "Helvetica-Bold", 7.5, (WIDTH - 4) * mm)[:2]):
                p.text(LEFT + 1.5, y + 11.5 + k * 3.4, part, 7.5, True, color=RED)
        y += 17
        p.rect(LEFT, y, WIDTH, 18)
        p.text(LEFT + 1.5, y + 3, "RECEBI OS PRODUTOS DESCRITOS NESTA NOTA", 5.5, color=GRAY)
        for x, w, label in ((LEFT + 8, 45, "Data"), (LEFT + 70, 112, "Assinatura do cliente")):
            p.line(x, y + 12.5, x + w, y + 12.5)
            p.text(x + w / 2, y + 15.8, label, 7, align="c", color=GRAY)

    def watermark():
        p.c.saveState()
        p.c.translate(A4[0] / 2, A4[1] / 2)
        p.c.rotate(45)
        p.c.setFillColor(RED)
        p.c.setFillAlpha(0.14)
        p.c.setFont("Helvetica-Bold", 90)
        p.c.drawCentredString(0, -30, "CANCELADA")
        p.c.restoreState()

    for n, rows in enumerate(pages):
        last = n == len(pages) - 1
        header()
        if n == 0:
            customer_box()
        table(first_top if n == 0 else other_top, BOTTOM - FOOTER_H if last else BOTTOM, rows)
        if last:
            footer()
        if cancelled:
            watermark()
        p.text(LEFT, 289, f"Venda {sale.number:06d} · {store.name}", 7, color=GRAY, width=150)
        p.text(LEFT + WIDTH, 289, f"Página {n + 1} de {len(pages)}", 7, align="r", color=GRAY)
        p.c.showPage()
    p.c.save()
    return buf.getvalue()
