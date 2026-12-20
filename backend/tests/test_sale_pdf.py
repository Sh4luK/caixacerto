import io

from pypdf import PdfReader

from .conftest import make_user


def _pdf(api, sid):
    r = api._r("GET", f"/sales/{sid}/pdf", 200)
    assert r.headers["content-type"] == "application/pdf"
    reader = PdfReader(io.BytesIO(r.content))
    assert [round(float(v)) for v in reader.pages[0].mediabox[2:]] == [595, 842]  # A4
    return reader, [pg.extract_text() for pg in reader.pages]


def test_pdf_detalha_itens_e_totais(admin, store_setup):
    s = admin.post("/sales", {
        "items": [{"product_id": store_setup["arroz"]["id"], "quantity": 2, "unit_price": "28.00"},
                  {"product_id": store_setup["tomate"]["id"], "quantity": "1.5"}],
        "discount": "3.00", "payments": [{"method": "pix", "amount": "65.00"}],
    }, expect=201).json()
    _, pages = _pdf(admin, s["id"])
    assert len(pages) == 1
    for part in ("NOTA DE VENDA", "sem valor fiscal", "Mercado Teste", "Arroz 5kg", "111", "28,00", "56,00",
                 "Tomate", "KG", "1,5", "12,00", "-R$ 4,00", "-R$ 3,00", "R$ 65,00", "Pix", "Página 1 de 1"):
        assert part in pages[0], part


def test_pdf_venda_cancelada_e_nome_fora_do_latin1(admin, store_setup):
    prod = admin.post("/products", {"name": "Açaí 🍇 & <b>polpa</b> " + "congelada " * 12, "cost": "1", "price": "2",
                                    "initial_stock": "5"}, expect=201).json()
    s = admin.post("/sales", {"items": [{"product_id": prod["id"], "quantity": 1}],
                              "payments": [{"method": "pix", "amount": "2"}]}, expect=201).json()
    admin.post(f"/sales/{s['id']}/cancel", {"reason": "cliente desistiu"}, expect=200)
    _, pages = _pdf(admin, s["id"])
    assert "Açaí ? & <b>polpa</b>" in pages[0]
    assert "VENDA CANCELADA" in pages[0] and "cliente desistiu" in pages[0]


def test_pdf_quebra_paginas_sem_perder_itens(admin, store_setup):
    ids = [admin.post("/products", {"name": f"Produto-{k:02d}", "cost": "1", "price": "2", "initial_stock": "9"},
                      expect=201).json()["id"] for k in range(70)]
    for n in (17, 18, 19, 30, 31, 32, 70):
        s = admin.post("/sales", {"items": [{"product_id": i, "quantity": 1} for i in ids[:n]],
                                  "payments": [{"method": "pix", "amount": str(2 * n)}]}, expect=201).json()
        _, pages = _pdf(admin, s["id"])
        text = "".join(pages)
        assert all(text.count(f"Produto-{k:02d}") == 1 for k in range(n))
        assert text.count("TOTAL DA VENDA") == 1 and "TOTAL DA VENDA" in pages[-1]
        assert "Produto-" in pages[-1]


def test_pdf_respeita_permissao(admin, client, store_setup):
    s = admin.post("/sales", {"items": [{"product_id": store_setup["arroz"]["id"], "quantity": 1}],
                              "payments": [{"method": "pix", "amount": "30"}]}, expect=201).json()
    operador, _ = make_user(admin, client, "operador", "4321")
    operador._r("GET", f"/sales/{s['id']}/pdf", 404)
    assert client.get(f"/sales/{s['id']}/pdf").status_code == 401


def test_pdf_lista_parcelas_do_boleto_no_quadro_de_pagamento(admin, store_setup):
    cli = admin.post("/customers", {"name": "Cliente Boleto", "credit_limit": "100.00"}, expect=201).json()
    s = admin.post("/sales", {
        "customer_id": cli["id"], "boleto_plan": "10_20_30",
        "items": [{"product_id": store_setup["arroz"]["id"], "quantity": 3}],
        "payments": [{"method": "dinheiro", "amount": "35.00"}, {"method": "pix", "amount": "10.00"},
                     {"method": "debito", "amount": "10.00"}, {"method": "credito", "amount": "10.00"},
                     {"method": "fiado", "amount": "10.00"}, {"method": "boleto", "amount": "20.00"}],
    }, expect=201).json()
    assert len(s["boletos"]) == 3
    _, pages = _pdf(admin, s["id"])
    assert len(pages) == 1
    for b in s["boletos"]:
        d = b["due_date"]
        assert f"Boleto {b['installment']}/3 - vence {d[8:]}/{d[5:7]}/{d[:4]}" in pages[0]
    for part in ("R$ 6,67", "R$ 6,66", "Troco", "R$ 5,00", "Vencimento do fiado", "Cartão de crédito", "Fiado"):
        assert part in pages[0], part
    assert "R$ 20,00" not in pages[0].split("PAGAMENTO")[1].split("TOTAIS")[0]  # sem a linha única de boleto
