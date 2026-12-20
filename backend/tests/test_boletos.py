from datetime import date, datetime, timedelta
from decimal import Decimal
from urllib.parse import quote
from zoneinfo import ZoneInfo

import pytest

from app.services import sales as sales_svc

from .conftest import Api, make_user

PLANOS = {"10_20_30": (10, 20, 30), "20_25_30": (20, 25, 30)}
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
PNG = b"\x89PNG\r\n\x1a\n" + bytes(range(256)) * 4
LINHA = "1234567890" * 4 + "1234567"  # 47 dígitos


def D(v) -> Decimal:
    return Decimal(str(v))


def loja_hoje() -> date:
    return datetime.now(ZoneInfo("America/Sao_Paulo")).date()


def cliente(api: Api, nome="Cliente Boleto") -> dict:
    return api.post("/customers", {"name": nome}, expect=201).json()


def venda_boleto(api: Api, cust: dict, product_id: str, plano="10_20_30", price="100.00", qty=1, expect=201):
    return api.post("/sales", {
        "customer_id": cust["id"], "boleto_plan": plano,
        "items": [{"product_id": product_id, "quantity": qty, "unit_price": price}],
        "payments": [{"method": "boleto", "amount": str(D(price) * qty)}],
    }, expect=expect)


def pedido(api: Api, cust: dict, product_id: str, qty=2, price="25.00", plano="10_20_30", **extra):
    return api.post("/orders", {
        "customer_id": cust["id"], "boleto_plan": plano,
        "items": [{"product_id": product_id, "quantity": qty, "unit_price": price}], **extra,
    }, expect=201).json()


def stock_of(api: Api, pid: str) -> Decimal:
    return D(next(p for p in api.get("/products") if p["id"] == pid)["stock"])


def enviar(api: Api, bid: str, nome: str, conteudo: bytes, tipo="application/octet-stream", expect=200):
    r = api.c.request("POST", f"/boletos/{bid}/file", headers=api.h, files={"file": (nome, conteudo, tipo)})
    assert r.status_code == expect, f"{r.status_code} {r.text}"
    return r


def baixar(api: Api, bid: str):
    return api.c.request("GET", f"/boletos/{bid}/file", headers=api.h)


# ------------------------------------------------------------------ vencimentos e divisão
@pytest.mark.parametrize("plano", PLANOS)
def test_vencimentos_das_duas_modalidades_no_fuso_da_loja(admin, store_setup, plano):
    s = venda_boleto(admin, cliente(admin), store_setup["arroz"]["id"], plano).json()
    assert s["boleto_plan"] == plano
    hoje = loja_hoje()
    assert [b["due_date"] for b in s["boletos"]] == [str(hoje + timedelta(days=d)) for d in PLANOS[plano]]
    assert [(b["installment"], b["installments"], b["status"]) for b in s["boletos"]] == [
        (1, 3, "aberto"), (2, 3, "aberto"), (3, 3, "aberto")]


@pytest.mark.parametrize("plano", PLANOS)
def test_vencimentos_contam_a_partir_do_dia_local_da_loja(admin, store_setup, monkeypatch, plano):
    monkeypatch.setattr(sales_svc, "store_today", lambda tz: date(2026, 1, 25))
    s = venda_boleto(admin, cliente(admin), store_setup["arroz"]["id"], plano).json()
    esperado = {"10_20_30": ["2026-02-04", "2026-02-14", "2026-02-24"],
                "20_25_30": ["2026-02-14", "2026-02-19", "2026-02-24"]}[plano]
    assert [b["due_date"] for b in s["boletos"]] == esperado


def test_divisao_de_centavos_soma_o_total_exato(admin, store_setup):
    arroz = store_setup["arroz"]["id"]
    cli = cliente(admin)
    s = venda_boleto(admin, cli, arroz, price="100.00").json()
    assert [D(b["amount"]) for b in s["boletos"]] == [D("33.34"), D("33.33"), D("33.33")]
    for preco in ("100.01", "0.05", "10.00", "99.99", "0.03"):
        s = venda_boleto(admin, cli, arroz, price=preco).json()
        assert sum(D(b["amount"]) for b in s["boletos"]) == D(preco)
        valores = [D(b["amount"]) for b in s["boletos"]]
        assert max(valores) - min(valores) <= D("0.01") and valores == sorted(valores, reverse=True)


def test_valor_baixo_demais_para_tres_parcelas_e_recusado(admin, store_setup):
    r = venda_boleto(admin, cliente(admin), store_setup["arroz"]["id"], price="0.02", expect=422)
    assert "baixo" in r.text
    assert admin.get("/sales") == []


def test_boleto_sem_cliente_e_sem_plano_sao_recusados(admin, store_setup):
    item = [{"product_id": store_setup["arroz"]["id"], "quantity": 1}]
    pag = [{"method": "boleto", "amount": "30.00"}]
    r = admin.post("/sales", {"items": item, "payments": pag, "boleto_plan": "10_20_30"})
    assert r.status_code == 422 and "cliente" in r.text
    r = admin.post("/sales", {"items": item, "payments": pag, "customer_id": cliente(admin)["id"]})
    assert r.status_code == 422 and "prazos" in r.text
    r = admin.post("/sales", {"items": item, "payments": pag, "customer_id": cliente(admin)["id"], "boleto_plan": "5_10_15"})
    assert r.status_code == 422
    assert admin.get("/sales") == [] and admin.get("/boletos") == []


def test_pagamento_misto_pix_e_boleto(admin, store_setup):
    s = admin.post("/sales", {
        "customer_id": cliente(admin)["id"], "boleto_plan": "20_25_30",
        "items": [{"product_id": store_setup["arroz"]["id"], "quantity": 2}],  # 60,00
        "payments": [{"method": "pix", "amount": "20.00"}, {"method": "boleto", "amount": "40.00"}],
    }, expect=201).json()
    assert D(s["total"]) == D("60.00")
    assert [D(b["amount"]) for b in s["boletos"]] == [D("13.34"), D("13.33"), D("13.33")]
    assert {p["method"]: D(p["amount"]) for p in s["payments"]} == {"pix": D("20.00"), "boleto": D("40.00")}


def test_venda_sem_boleto_nao_guarda_plano(admin, store_setup):
    s = admin.post("/sales", {"boleto_plan": "10_20_30", "items": [{"product_id": store_setup["arroz"]["id"], "quantity": 1}],
                              "payments": [{"method": "pix", "amount": "30.00"}]}, expect=201).json()
    assert s["boleto_plan"] is None and s["boletos"] == []


# ------------------------------------------------------------------ pedidos
def test_pedido_nao_mexe_no_estoque_e_pode_ser_editado_e_cancelado(admin, store_setup):
    arroz = store_setup["arroz"]["id"]
    cli = cliente(admin)
    o = pedido(admin, cli, arroz, qty=2, price="25.00", discount="5.00", note="entrega sexta")
    assert o["status"] == "aberto" and o["sale_id"] is None and o["customer_name"] == cli["name"]
    assert D(o["subtotal"]) == D("50.00") and D(o["total"]) == D("45.00") and o["boleto_plan"] == "10_20_30"
    assert stock_of(admin, arroz) == D("10")

    o2 = admin.put(f"/orders/{o['id']}", {
        "customer_id": cli["id"], "boleto_plan": "20_25_30", "discount": "0",
        "items": [{"product_id": arroz, "quantity": 3, "unit_price": "24.00"},
                  {"product_id": store_setup["feijao"]["id"], "quantity": 1}],
    }, expect=200).json()
    assert o2["number"] == o["number"] and o2["boleto_plan"] == "20_25_30"
    assert D(o2["total"]) == D("81.00") and len(o2["items"]) == 2
    assert stock_of(admin, arroz) == D("10")
    assert [x["id"] for x in admin.get("/orders?status=aberto")] == [o["id"]]

    c = admin.post(f"/orders/{o['id']}/cancel", expect=200).json()
    assert c["status"] == "cancelado"
    assert admin.put(f"/orders/{o['id']}", {"customer_id": cli["id"], "items": [{"product_id": arroz, "quantity": 1}]}).status_code == 409
    assert admin.post(f"/orders/{o['id']}/cancel").status_code == 409
    assert admin.post(f"/orders/{o['id']}/sale", {}).status_code == 409
    assert admin.get("/sales") == [] and stock_of(admin, arroz) == D("10")


def test_pedido_recusa_desconto_maior_e_produto_fracionado_em_unidade(admin, store_setup):
    arroz, cli = store_setup["arroz"]["id"], cliente(admin)
    r = admin.post("/orders", {"customer_id": cli["id"], "discount": "99",
                               "items": [{"product_id": arroz, "quantity": 1}]})
    assert r.status_code == 422
    r = admin.post("/orders", {"customer_id": cli["id"], "items": [{"product_id": arroz, "quantity": "1.5"}]})
    assert r.status_code == 422


def test_pedido_vira_venda_com_preco_do_pedido_baixa_e_tres_boletos(admin, store_setup):
    arroz = store_setup["arroz"]["id"]
    o = pedido(admin, cliente(admin), arroz, qty=2, price="25.00", discount="1.00")  # lista 30,00; total 49,00
    s = admin.post(f"/orders/{o['id']}/sale", {}, expect=201).json()
    it = s["items"][0]
    assert D(it["unit_price"]) == D("25.00") and D(it["list_price"]) == D("30.00")
    assert D(s["total"]) == D("49.00") and s["customer_id"] == o["customer_id"]
    assert [p["method"] for p in s["payments"]] == ["boleto"]
    assert [D(b["amount"]) for b in s["boletos"]] == [D("16.34"), D("16.33"), D("16.33")]
    assert s["boleto_plan"] == "10_20_30"
    assert stock_of(admin, arroz) == D("8")
    feito = next(x for x in admin.get("/orders") if x["id"] == o["id"])
    assert feito["status"] == "faturado" and feito["sale_id"] == s["id"] and feito["sale_number"] == s["number"]
    assert len(admin.get("/boletos")) == 3


def test_pedido_com_pagamento_misto_e_plano_na_hora(admin, store_setup):
    o = pedido(admin, cliente(admin), store_setup["arroz"]["id"], qty=2, price="30.00", plano=None)
    s = admin.post(f"/orders/{o['id']}/sale", {
        "boleto_plan": "20_25_30", "payments": [{"method": "pix", "amount": "30.00"}, {"method": "boleto", "amount": "30.00"}],
    }, expect=201).json()
    assert s["boleto_plan"] == "20_25_30" and sum(D(b["amount"]) for b in s["boletos"]) == D("30.00")
    # sem plano nenhum, o pedido não gera a venda
    o = pedido(admin, cliente(admin, "Outro"), store_setup["arroz"]["id"], plano=None)
    r = admin.post(f"/orders/{o['id']}/sale", {})
    assert r.status_code == 422 and "prazos" in r.text


def test_segunda_geracao_de_venda_e_recusada_com_409(admin, store_setup):
    arroz = store_setup["arroz"]["id"]
    o = pedido(admin, cliente(admin), arroz)
    admin.post(f"/orders/{o['id']}/sale", {}, expect=201)
    assert admin.post(f"/orders/{o['id']}/sale", {}).status_code == 409
    assert len(admin.get("/sales")) == 1 and stock_of(admin, arroz) == D("8")


def test_falha_na_venda_mantem_pedido_aberto(admin, store_setup):
    arroz = store_setup["arroz"]["id"]
    cli = cliente(admin)
    grande = pedido(admin, cli, arroz, qty=11)
    r = admin.post(f"/orders/{grande['id']}/sale", {})
    assert r.status_code == 422 and "Estoque insuficiente" in r.text
    assert stock_of(admin, arroz) == D("10") and admin.get("/sales") == []
    assert next(x for x in admin.get("/orders") if x["id"] == grande["id"])["status"] == "aberto"

    ok = pedido(admin, cli, arroz, qty=1)
    admin.post("/cash/close", {"counted_amount": "100.00"}, expect=200)
    r = admin.post(f"/orders/{ok['id']}/sale", {})
    assert r.status_code >= 400, r.text
    assert next(x for x in admin.get("/orders") if x["id"] == ok["id"])["status"] == "aberto"
    assert admin.get("/sales") == [] and admin.get("/boletos") == []
    admin.post("/cash/open", {"opening_amount": "100.00"}, expect=201)
    admin.post(f"/orders/{ok['id']}/sale", {}, expect=201)  # o mesmo pedido ainda pode ser faturado


def test_cancelar_venda_cancela_boletos_e_reabre_o_pedido(admin, store_setup):
    arroz = store_setup["arroz"]["id"]
    o = pedido(admin, cliente(admin), arroz, qty=2)
    s = admin.post(f"/orders/{o['id']}/sale", {}, expect=201).json()
    c = admin.post(f"/sales/{s['id']}/cancel", {"reason": "cliente desistiu"}, expect=200).json()
    assert c["status"] == "cancelada" and [b["status"] for b in c["boletos"]] == ["cancelado"] * 3
    assert stock_of(admin, arroz) == D("10")
    reaberto = next(x for x in admin.get("/orders") if x["id"] == o["id"])
    assert reaberto["status"] == "aberto" and reaberto["sale_id"] is None
    assert admin.get("/boletos?status=aberto") == []

    de_novo = admin.post(f"/orders/{o['id']}/sale", {}, expect=201).json()
    assert de_novo["id"] != s["id"] and len(de_novo["boletos"]) == 3
    assert stock_of(admin, arroz) == D("8")
    assert len(admin.get("/boletos?status=aberto")) == 3


def test_cancelamento_recusado_com_boleto_pago_e_aceito_apos_reabrir(admin, store_setup):
    arroz = store_setup["arroz"]["id"]
    s = venda_boleto(admin, cliente(admin), arroz).json()
    b1 = s["boletos"][0]["id"]
    pago = admin.post(f"/boletos/{b1}/status", {"paid": True}, expect=200).json()
    assert pago["status"] == "pago" and pago["paid_at"]
    r = admin.post(f"/sales/{s['id']}/cancel", {"reason": "cliente desistiu"})
    assert r.status_code == 422 and "boleto pago" in r.text
    assert admin.get(f"/sales/{s['id']}")["status"] == "concluida" and stock_of(admin, arroz) == D("9")
    assert [b["status"] for b in admin.get(f"/sales/{s['id']}")["boletos"]] == ["pago", "aberto", "aberto"]

    aberto = admin.post(f"/boletos/{b1}/status", {"paid": False}, expect=200).json()
    assert aberto["status"] == "aberto" and aberto["paid_at"] is None
    admin.post(f"/sales/{s['id']}/cancel", {"reason": "cliente desistiu"}, expect=200)
    assert stock_of(admin, arroz) == D("10")
    assert admin.post(f"/boletos/{b1}/status", {"paid": True}).status_code == 409  # boleto cancelado não é baixado


# ------------------------------------------------------------------ anexos e linha digitável
def test_anexo_pdf_e_png_com_download_identico_nome_com_acento_e_remocao(admin, store_setup):
    s = venda_boleto(admin, cliente(admin), store_setup["arroz"]["id"]).json()
    b1, b2 = s["boletos"][0]["id"], s["boletos"][1]["id"]

    out = enviar(admin, b1, "Boleto açaí nº 1.pdf", PDF, "application/pdf").json()
    assert out["file_name"] == "Boleto açaí nº 1.pdf"
    r = baixar(admin, b1)
    assert r.status_code == 200 and r.content == PDF and r.headers["content-type"] == "application/pdf"
    assert f"filename*=UTF-8''{quote('Boleto açaí nº 1.pdf')}" in r.headers["content-disposition"]

    enviar(admin, b2, "parcela2.png", PNG, "image/png")
    r = baixar(admin, b2)
    assert r.content == PNG and r.headers["content-type"] == "image/png"

    nova = enviar(admin, b1, "../../etc/passwd.pdf", PDF + b"x").json()  # reenviar substitui; caminho é descartado
    assert nova["file_name"] == "passwd.pdf" and baixar(admin, b1).content == PDF + b"x"

    rem = admin._r("DELETE", f"/boletos/{b1}/file", 200).json()
    assert rem["file_name"] is None
    assert baixar(admin, b1).status_code == 404
    assert baixar(admin, b2).content == PNG  # a outra parcela segue intacta
    listado = {b["id"]: b for b in admin.get("/boletos")}
    assert listado[b1]["file_name"] is None and listado[b2]["file_name"] == "parcela2.png"


def test_anexo_recusa_tipo_falso_e_arquivo_acima_de_5mb(admin, store_setup):
    s = venda_boleto(admin, cliente(admin), store_setup["arroz"]["id"]).json()
    bid = s["boletos"][0]["id"]
    r = enviar(admin, bid, "boleto.pdf", b"<html><script>alert(1)</script></html>", "application/pdf", expect=422)
    assert "PDF, PNG ou JPG" in r.text
    enviar(admin, bid, "vazio.pdf", b"", "application/pdf", expect=422)
    grande = b"%PDF-" + b"0" * (5 * 1024 * 1024)
    r = enviar(admin, bid, "grande.pdf", grande, "application/pdf", expect=422)
    assert "5 MB" in r.text
    assert baixar(admin, bid).status_code == 404
    enviar(admin, bid, "limite.pdf", (b"%PDF-" + b"0" * (5 * 1024 * 1024))[: 5 * 1024 * 1024], "application/pdf")


def test_anexo_em_boleto_cancelado_e_recusado(admin, store_setup):
    s = venda_boleto(admin, cliente(admin), store_setup["arroz"]["id"]).json()
    admin.post(f"/sales/{s['id']}/cancel", {"reason": "cliente desistiu"}, expect=200)
    enviar(admin, s["boletos"][0]["id"], "b.pdf", PDF, "application/pdf", expect=409)
    assert admin.put(f"/boletos/{s['boletos'][0]['id']}", {"digitable_line": LINHA}).status_code == 409


def test_linha_digitavel_aceita_pontuacao_e_recusa_tamanho_errado(admin, store_setup):
    s = venda_boleto(admin, cliente(admin), store_setup["arroz"]["id"]).json()
    bid = s["boletos"][0]["id"]
    d = LINHA
    formatada = f"{d[:5]}.{d[5:10]} {d[10:15]}.{d[15:21]} {d[21:26]}.{d[26:32]} {d[32]} {d[33:]}"
    assert admin.put(f"/boletos/{bid}", {"digitable_line": formatada}, expect=200).json()["digitable_line"] == d
    assert admin.put(f"/boletos/{bid}", {"digitable_line": d[:46]}).status_code == 422
    assert admin.put(f"/boletos/{bid}", {"digitable_line": d + "1" * 2}).status_code == 422
    assert admin.put(f"/boletos/{bid}", {"digitable_line": "1" * 48}, expect=200).json()["digitable_line"] == "1" * 48
    assert admin.put(f"/boletos/{bid}", {"digitable_line": ""}, expect=200).json()["digitable_line"] is None
    assert admin.get("/boletos")[0]["digitable_line"] in (None, d)  # lista reflete o valor gravado


# ------------------------------------------------------------------ permissões e isolamento
def test_operador_so_ve_os_proprios_pedidos_e_boletos_e_nao_da_baixa(admin, client, store_setup):
    arroz = store_setup["arroz"]["id"]
    cli = cliente(admin)
    operador, _ = make_user(admin, client, "operador", "4321")
    operador.post("/cash/open", {"opening_amount": "0"}, expect=201)

    do_admin = venda_boleto(admin, cli, arroz).json()
    pedido_admin = pedido(admin, cli, arroz)
    assert operador.get("/boletos") == [] and operador.get("/orders") == []
    bid = do_admin["boletos"][0]["id"]
    assert operador.put(f"/boletos/{bid}", {"digitable_line": LINHA}).status_code == 404
    assert baixar(operador, bid).status_code == 404
    enviar(operador, bid, "x.pdf", PDF, "application/pdf", expect=404)
    assert operador.put(f"/orders/{pedido_admin['id']}", {"customer_id": cli["id"],
                        "items": [{"product_id": arroz, "quantity": 1}]}).status_code == 404
    assert operador.post(f"/orders/{pedido_admin['id']}/cancel").status_code == 404
    assert operador.post(f"/orders/{pedido_admin['id']}/sale", {}).status_code == 404

    proprio = pedido(operador, cli, arroz, qty=1, price="30.00")
    venda = operador.post(f"/orders/{proprio['id']}/sale", {}, expect=201).json()
    assert [o["id"] for o in operador.get("/orders")] == [proprio["id"]]
    assert {b["sale_id"] for b in operador.get("/boletos")} == {venda["id"]}
    meu = venda["boletos"][0]["id"]
    operador.put(f"/boletos/{meu}", {"digitable_line": LINHA}, expect=200)
    enviar(operador, meu, "meu.pdf", PDF, "application/pdf")
    assert baixar(operador, meu).content == PDF
    assert operador.post(f"/boletos/{meu}/status", {"paid": True}).status_code == 403
    assert len(admin.get("/boletos")) == 6 and len(admin.get("/orders")) == 2  # o gerente enxerga tudo


def test_outra_loja_recebe_404(admin, client, store_setup):
    arroz = store_setup["arroz"]["id"]
    cli = cliente(admin)
    venda = venda_boleto(admin, cli, arroz).json()
    o = pedido(admin, cli, arroz)
    bid = venda["boletos"][0]["id"]
    enviar(admin, bid, "b.pdf", PDF, "application/pdf")

    r = client.post("/auth/signup", json={"store_name": "Outra Loja", "owner_name": "Outro", "email": "outro@teste.com",
                                          "password": "senha-forte-2"})
    assert r.status_code == 201, r.text
    outra = Api(client, r.json()["access_token"])
    assert outra.get("/boletos") == [] and outra.get("/orders") == []
    assert outra.put(f"/boletos/{bid}", {"digitable_line": LINHA}).status_code == 404
    assert outra.post(f"/boletos/{bid}/status", {"paid": True}).status_code == 404
    assert baixar(outra, bid).status_code == 404
    assert outra._r("DELETE", f"/boletos/{bid}/file").status_code == 404
    enviar(outra, bid, "x.pdf", PDF, "application/pdf", expect=404)
    assert outra.put(f"/orders/{o['id']}", {"customer_id": cli["id"], "items": [{"product_id": arroz, "quantity": 1}]}).status_code == 404
    assert outra.post(f"/orders/{o['id']}/cancel").status_code == 404
    assert outra.post(f"/orders/{o['id']}/sale", {}).status_code == 404
    assert outra.post("/orders", {"customer_id": cli["id"], "items": [{"product_id": arroz, "quantity": 1}]}).status_code == 404
    assert baixar(admin, bid).content == PDF  # nada mudou na loja de origem


# ------------------------------------------------------------------ caixa e fiado
def test_boleto_nao_entra_no_dinheiro_esperado_do_caixa(admin, store_setup):
    arroz = store_setup["arroz"]["id"]
    antes = admin.get("/cash/current")["session"]
    assert D(antes["expected_cash"]) == D("100.00")
    venda_boleto(admin, cliente(admin), arroz)
    admin.post("/sales", {
        "customer_id": cliente(admin, "Outro")["id"], "boleto_plan": "20_25_30",
        "items": [{"product_id": arroz, "quantity": 2}],
        "payments": [{"method": "pix", "amount": "20.00"}, {"method": "boleto", "amount": "40.00"}],
    }, expect=201)
    cur = admin.get("/cash/current")["session"]
    assert D(cur["expected_cash"]) == D("100.00") and D(cur["cash_sales"]) == D("0")
    assert D(cur["sales_by_method"]["boleto"]) == D("140.00") and D(cur["sales_by_method"]["pix"]) == D("20.00")
    assert D(admin.post("/cash/close", {"counted_amount": "100.00"}, expect=200).json()["difference"]) == D("0.00")


def test_fiado_nao_pode_ser_recebido_em_boleto(admin, store_setup):
    cli = admin.post("/customers", {"name": "Cliente Fiado", "credit_limit": "100.00"}, expect=201).json()
    admin.post("/sales", {"customer_id": cli["id"], "items": [{"product_id": store_setup["arroz"]["id"], "quantity": 1}],
                          "payments": [{"method": "fiado", "amount": "30.00"}]}, expect=201)
    r = admin.post(f"/customers/{cli['id']}/payments", {"amount": "10.00", "method": "boleto"})
    assert r.status_code == 422 and "boleto" in r.text
    assert D(admin.get(f"/customers/{cli['id']}/statement")["balance"]) == D("30.00")
