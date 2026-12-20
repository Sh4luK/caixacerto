import threading
from decimal import Decimal

from sqlalchemy import select

from app.db import SessionLocal
from app.models import StockMovement

from .conftest import Api, make_user


def D(v) -> Decimal:
    return Decimal(str(v))


def stock_of(api: Api, pid: str) -> Decimal:
    return D(next(p for p in api.get("/products") if p["id"] == pid)["stock"])


def test_venda_baixa_estoque_calcula_lucro_e_troco(admin, store_setup):
    a, f = store_setup["arroz"], store_setup["feijao"]
    sale = admin.post("/sales", {
        "items": [{"product_id": a["id"], "quantity": 2}, {"product_id": f["id"], "quantity": 1, "unit_price": "8.00"}],
        "discount": "1.00",
        "payments": [{"method": "dinheiro", "amount": "70.00"}],
    }, expect=201).json()
    assert D(sale["subtotal"]) == D("68.00")
    assert D(sale["list_subtotal"]) == D("69.00")
    assert D(sale["total"]) == D("67.00")
    assert D(sale["change_given"]) == D("3.00")
    assert D(sale["payments"][0]["amount"]) == D("67.00")  # dinheiro gravado líquido do troco
    assert stock_of(admin, a["id"]) == D("8")
    assert stock_of(admin, f["id"]) == D("4")
    k = admin.get("/reports/summary")["period"]
    assert D(k["revenue"]) == D("67.00")
    assert D(k["gross_profit"]) == D("67.00") - (2 * D("20") + D("6"))


def test_estoque_insuficiente_bloqueia_e_nao_grava_nada(admin, store_setup):
    a = store_setup["arroz"]
    r = admin.post("/sales", {"items": [{"product_id": a["id"], "quantity": 11}],
                              "payments": [{"method": "pix", "amount": "330.00"}]})
    assert r.status_code == 422 and "Estoque insuficiente" in r.text
    assert stock_of(admin, a["id"]) == D("10")
    assert admin.get("/sales") == []


def test_unidade_inteira_e_fracionado(admin, store_setup):
    r = admin.post("/sales", {"items": [{"product_id": store_setup["arroz"]["id"], "quantity": "1.5"}],
                              "payments": [{"method": "pix", "amount": "45.00"}]})
    assert r.status_code == 422
    s = admin.post("/sales", {"items": [{"product_id": store_setup["tomate"]["id"], "quantity": "1.255"}],
                              "payments": [{"method": "pix", "amount": "10.04"}]}, expect=201).json()
    assert D(s["total"]) == D("10.04")


def test_pagamento_insuficiente_e_troco_sem_dinheiro(admin, store_setup):
    a = store_setup["arroz"]["id"]
    r = admin.post("/sales", {"items": [{"product_id": a, "quantity": 1}], "payments": [{"method": "pix", "amount": "29.00"}]})
    assert r.status_code == 422
    r = admin.post("/sales", {"items": [{"product_id": a, "quantity": 1}], "payments": [{"method": "pix", "amount": "40.00"}]})
    assert r.status_code == 422 and "Troco" in r.text


def test_idempotencia_client_ref(admin, store_setup):
    body = {"client_ref": "pdv1-0001", "items": [{"product_id": store_setup["arroz"]["id"], "quantity": 1}],
            "payments": [{"method": "pix", "amount": "30.00"}]}
    s1 = admin.post("/sales", body, expect=201).json()
    s2 = admin.post("/sales", body, expect=201).json()
    assert s1["id"] == s2["id"]
    assert stock_of(admin, store_setup["arroz"]["id"]) == D("9")


def test_vendas_concorrentes_nao_vendem_mais_que_o_estoque(admin, store_setup, client):
    a = store_setup["feijao"]["id"]  # estoque 5
    results = []

    def sell():
        r = client.post("/sales", headers=admin.h, json={
            "items": [{"product_id": a, "quantity": 1}], "payments": [{"method": "pix", "amount": "9.00"}]})
        results.append(r.status_code)

    threads = [threading.Thread(target=sell) for _ in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert results.count(201) == 5
    assert stock_of(admin, a) == 0


def test_venda_exige_caixa_aberto(admin, client):
    p = admin.post("/products", {"name": "X", "cost": "1", "price": "2", "initial_stock": "5"}, expect=201).json()
    r = admin.post("/sales", {"items": [{"product_id": p["id"], "quantity": 1}], "payments": [{"method": "pix", "amount": "2"}]})
    assert r.status_code == 409


def test_fechamento_de_caixa_diferenca_correta(admin, store_setup):
    a = store_setup["arroz"]["id"]
    admin.post("/sales", {"items": [{"product_id": a, "quantity": 1}], "payments": [{"method": "dinheiro", "amount": "50.00"}]}, expect=201)
    admin.post("/sales", {"items": [{"product_id": a, "quantity": 1}], "payments": [{"method": "pix", "amount": "30.00"}]}, expect=201)
    admin.post("/cash/movements", {"kind": "suprimento", "amount": "20.00"}, expect=200)
    admin.post("/cash/movements", {"kind": "sangria", "amount": "50.00"}, expect=200)
    cur = admin.get("/cash/current")["session"]
    # 100 abertura + 30 dinheiro (50 - 20 troco) + 20 suprimento - 50 sangria
    assert D(cur["expected_cash"]) == D("100.00")
    assert D(cur["sales_by_method"]["pix"]) == D("30.00")
    closed = admin.post("/cash/close", {"counted_amount": "95.00"}, expect=200).json()
    assert D(closed["difference"]) == D("-5.00")
    assert admin.get("/cash/current")["session"] is None


def test_sangria_maior_que_o_caixa_bloqueada(admin, store_setup):
    r = admin.post("/cash/movements", {"kind": "sangria", "amount": "150.00"})
    assert r.status_code == 422


def test_cancelamento_estorna_estoque_caixa_e_fiado(admin, store_setup):
    a = store_setup["arroz"]["id"]
    cust = admin.post("/customers", {"name": "Cliente Fiado", "credit_limit": "100.00"}, expect=201).json()
    s1 = admin.post("/sales", {"items": [{"product_id": a, "quantity": 1}], "payments": [{"method": "dinheiro", "amount": "30.00"}]}, expect=201).json()
    s2 = admin.post("/sales", {"customer_id": cust["id"], "items": [{"product_id": a, "quantity": 2}],
                               "payments": [{"method": "fiado", "amount": "60.00"}]}, expect=201).json()
    assert D(admin.get(f"/customers/{cust['id']}/statement")["balance"]) == D("60.00")
    admin.post(f"/sales/{s1['id']}/cancel", {"reason": "erro de digitação"}, expect=200)
    admin.post(f"/sales/{s2['id']}/cancel", {"reason": "cliente desistiu"}, expect=200)
    assert stock_of(admin, a) == D("10")
    assert D(admin.get(f"/customers/{cust['id']}/statement")["balance"]) == D("0.00")
    cur = admin.get("/cash/current")["session"]
    assert D(cur["expected_cash"]) == D("100.00")
    assert admin.post(f"/sales/{s1['id']}/cancel", {"reason": "de novo"}).status_code == 409
    with SessionLocal() as db:
        kinds = [m.kind.value for m in db.scalars(select(StockMovement).where(StockMovement.product_id == a))]
    assert kinds.count("cancelamento") == 2


def test_fiado_limite_e_recebimento_parcial_fifo(admin, store_setup):
    a = store_setup["arroz"]["id"]
    sem_limite = admin.post("/customers", {"name": "Sem Limite"}, expect=201).json()
    r = admin.post("/sales", {"customer_id": sem_limite["id"], "items": [{"product_id": a, "quantity": 1}],
                              "payments": [{"method": "fiado", "amount": "30.00"}]})
    assert r.status_code == 422
    c = admin.post("/customers", {"name": "Com Limite", "credit_limit": "70.00"}, expect=201).json()
    for _ in range(2):
        admin.post("/sales", {"customer_id": c["id"], "items": [{"product_id": a, "quantity": 1}],
                              "payments": [{"method": "fiado", "amount": "30.00"}]}, expect=201)
    r = admin.post("/sales", {"customer_id": c["id"], "items": [{"product_id": a, "quantity": 1}],
                              "payments": [{"method": "fiado", "amount": "30.00"}]})
    assert r.status_code == 422 and "Limite" in r.text
    res = admin.post(f"/customers/{c['id']}/payments", {"amount": "40.00", "method": "dinheiro"}, expect=200).json()
    assert D(res["balance"]) == D("20.00")
    st = admin.get(f"/customers/{c['id']}/statement")
    statuses = sorted(x["status"] for x in st["credits"])
    assert statuses == ["aberto", "pago"]
    assert D(admin.get("/cash/current")["session"]["movements"]["recebimento_fiado"]) == D("40.00")
    assert admin.post(f"/customers/{c['id']}/payments", {"amount": "25.00"}).status_code == 422


def test_permissoes_operador(admin, store_setup, client):
    op, _ = make_user(admin, client, "operador", "1234", "Operador")
    assert op.post("/products", {"name": "Y", "price": "1"}).status_code == 403
    assert op._r("GET", "/reports/summary").status_code == 403
    assert op._r("GET", "/advisor/insights").status_code == 403
    assert op._r("GET", "/users").status_code == 403
    op.post("/cash/open", {"opening_amount": "50"}, expect=201)
    a = store_setup["arroz"]["id"]
    # operador concede no máximo 10% de desconto
    r = op.post("/sales", {"items": [{"product_id": a, "quantity": 1, "unit_price": "25.00"}],
                           "payments": [{"method": "pix", "amount": "25.00"}]})
    assert r.status_code == 403
    op.post("/sales", {"items": [{"product_id": a, "quantity": 1, "unit_price": "27.00"}],
                       "payments": [{"method": "pix", "amount": "27.00"}]}, expect=201)
    # operador vê só as próprias vendas
    admin.post("/sales", {"items": [{"product_id": a, "quantity": 1}], "payments": [{"method": "pix", "amount": "30"}]}, expect=201)
    assert len(op.get("/sales")) == 1


def test_pin_bloqueia_apos_tentativas(admin, client):
    admin.post("/users", {"name": "Op", "role": "operador", "pin": "4321"}, expect=201)
    store_id = admin.get("/store")["id"]
    for _ in range(5):
        assert client.post("/auth/pin", json={"store_id": store_id, "pin": "0000"}).status_code == 401
    assert client.post("/auth/pin", json={"store_id": store_id, "pin": "4321"}).status_code == 429


def test_isolamento_entre_lojas(admin, store_setup, client):
    r = client.post("/auth/signup", json={"store_name": "Outra", "owner_name": "Outro", "email": "o@o.com", "password": "senha-forte-2"})
    other = Api(client, r.json()["access_token"])
    assert other.get("/products") == []
    assert other._r("GET", f"/sales/{'0' * 8}-0000-0000-0000-{'0' * 12}").status_code == 404
    r = other.post("/sales", {"items": [{"product_id": store_setup["arroz"]["id"], "quantity": 1}],
                              "payments": [{"method": "pix", "amount": "30"}]})
    assert r.status_code in (409, 422)


def test_transferencia_e_compra_com_custo_medio(admin, store_setup):
    u2 = admin.post("/units", {"name": "Filial"}, expect=201).json()
    a = store_setup["arroz"]["id"]
    admin.post("/transfers", {"from_unit_id": admin.get("/units")[0]["id"], "to_unit_id": u2["id"],
                              "items": [{"product_id": a, "quantity": 4}]}, expect=201)
    assert stock_of(admin, a) == D("6")
    r = admin.post("/transfers", {"from_unit_id": admin.get("/units")[0]["id"], "to_unit_id": u2["id"],
                                  "items": [{"product_id": a, "quantity": 7}]})
    assert r.status_code == 422
    po = admin.post("/purchases", {"supplier_id": store_setup["supplier"]["id"],
                                   "items": [{"product_id": a, "quantity": 6, "unit_cost": "26.00"}]}, expect=201).json()
    admin.post(f"/purchases/{po['id']}/receive", expect=200)
    p = next(x for x in admin.get("/products") if x["id"] == a)
    assert D(p["stock"]) == D("12")
    assert D(p["cost"]) == D("23.00")  # (6*20 + 6*26)/12
    assert admin.post(f"/purchases/{po['id']}/receive").status_code == 409


def test_inventario_ajusta_para_saldo_contado(admin, store_setup):
    a = store_setup["arroz"]["id"]
    admin.post("/stock/adjust", {"product_id": a, "kind": "ajuste", "quantity": "7", "note": "contagem"}, expect=200)
    assert stock_of(admin, a) == D("7")
    admin.post("/stock/adjust", {"product_id": a, "kind": "perda", "quantity": "2"}, expect=200)
    assert stock_of(admin, a) == D("5")
    assert admin.post("/stock/adjust", {"product_id": a, "kind": "saida", "quantity": "6"}).status_code == 422
