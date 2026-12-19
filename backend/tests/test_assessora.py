from datetime import date, timedelta
from decimal import Decimal

from app.db import SessionLocal
from app.models import Store
from app.services import insights

from .conftest import Api


def refresh():
    with SessionLocal() as db:
        for s in db.query(Store).all():
            insights.refresh(db, s)
        db.commit()


def test_prejuizo_gera_recomendacao_aplicavel(admin: Api, store_setup):
    p = admin.post("/products", {"name": "Requeijão", "cost": "7.20", "price": "6.99", "initial_stock": "10"}, expect=201).json()
    refresh()
    recs = admin.get("/advisor/insights")
    rec = next(r for r in recs if r["kind"] == "prejuizo")
    assert rec["severity"] == "alta"
    res = admin.post(f"/advisor/insights/{rec['id']}/apply", expect=200).json()
    assert Decimal(res["after"]) > Decimal("7.20")
    prod = next(x for x in admin.get("/products") if x["id"] == p["id"])
    assert Decimal(prod["price"]) == Decimal(res["after"])
    assert admin.post(f"/advisor/insights/{rec['id']}/apply").status_code == 409
    refresh()
    assert not [r for r in admin.get("/advisor/insights") if r["kind"] == "prejuizo"]


def test_ruptura_gera_pedido_de_compra(admin: Api, store_setup):
    f = store_setup["feijao"]["id"]  # estoque 5
    for _ in range(5):
        admin.post("/sales", {"items": [{"product_id": f, "quantity": 1}], "payments": [{"method": "pix", "amount": "9"}]}, expect=201)
    refresh()
    rec = next(r for r in admin.get("/advisor/insights") if r["kind"] == "reposicao")
    assert rec["action"]["type"] == "create_purchase"
    res = admin.post(f"/advisor/insights/{rec['id']}/apply", expect=200).json()
    assert res["purchase"]["status"] == "rascunho"
    assert res["purchase"]["source"] == "assessora"
    assert any(i["product_id"] == f for i in res["purchase"]["items"])


def test_validade_proxima_sugere_promocao(admin: Api, store_setup):
    exp = (date.today() + timedelta(days=3)).isoformat()
    admin.post("/products", {"name": "Iogurte", "cost": "5", "price": "8", "expiry_date": exp, "initial_stock": "30"}, expect=201)
    refresh()
    rec = next(r for r in admin.get("/advisor/insights") if r["kind"] == "validade")
    res = admin.post(f"/advisor/insights/{rec['id']}/apply", expect=200).json()
    assert Decimal(res["promo_price"]) < Decimal("8")


def test_descartar_nao_reaparece_imediatamente(admin: Api, store_setup):
    admin.post("/products", {"name": "Prejuízo", "cost": "10", "price": "9", "initial_stock": "1"}, expect=201)
    refresh()
    rec = next(r for r in admin.get("/advisor/insights") if r["kind"] == "prejuizo")
    admin.post(f"/advisor/insights/{rec['id']}/dismiss", expect=200)
    refresh()
    assert not [r for r in admin.get("/advisor/insights") if r["kind"] == "prejuizo"]


def test_briefing_sem_ia_usa_regras_e_chat_indisponivel(admin: Api, store_setup):
    b = admin.get("/advisor/briefing")
    assert b["generated_by"] == "regras"
    r = admin.post("/advisor/chat", {"message": "Como estão as vendas?"})
    assert r.status_code == 503


def test_ia_simulada_sem_chave(admin: Api, store_setup, monkeypatch):
    from app.config import get_settings

    assert admin.get("/advisor/status")["ai_enabled"] is False
    assert admin.post("/advisor/chat", {"message": "oi"}).status_code == 503

    monkeypatch.setattr(get_settings(), "advisor_model", "fake")
    assert admin.get("/advisor/status") == {"ai_enabled": True, "model": "fake"}

    admin.post("/products", {"name": "Café 500g", "cost": "12", "price": "18", "initial_stock": "0", "min_stock": "5"}, expect=201)
    res = admin.post("/advisor/chat", {"message": "O que está acabando no estoque?"}, expect=200).json()
    assert "simulada" in res["answer"] and "Alertas de estoque" in res["answer"] and "Café 500g" in res["answer"]
    last = res["messages"][-1]
    assert last["role"] == "assistant" and last["tools"] == ["alertas_de_estoque"]

    again = admin.post("/advisor/chat", {"message": "e o fiado?", "conversation_id": res["conversation_id"]}, expect=200).json()
    assert "Fiado em aberto" in again["answer"] and len(again["messages"]) == 4

    b = admin.get("/advisor/briefing?force=true")
    assert b["generated_by"] == "simulado" and "simulada" in b["content"]


def test_ia_simulada_ignora_contexto_na_escolha_de_ferramentas():
    from datetime import date as d

    from app.services import fake_ai

    q = "[Contexto: loja Mercado Bom Preço; unidade Centro; hoje 2026-12-17]\n\nComo foram as vendas da semana?"
    assert [n for n, _ in fake_ai._pick_tools(q, d(2026, 12, 17))] == ["consultar_indicadores"]
    q2 = "[Contexto: loja X; hoje 2026-12-17]\n\nQuem está devendo fiado?"
    assert [n for n, _ in fake_ai._pick_tools(q2, d(2026, 12, 17))] == ["fiado_em_aberto"]
