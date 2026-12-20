"""Cadastro, configuração da loja, terminal por PIN, recuperação de senha, e-mail e consultas externas."""
import hashlib
import logging
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import jwt
import pytest
from sqlalchemy import select

from app.config import get_settings
from app.db import SessionLocal
from app.documents import format_cnpj, format_cpf, parse_document
from app.models import PasswordReset, Store, User
from app.services import mailer

from .conftest import Api, make_user

CPF = "529.982.247-25"
CNPJ = "11.222.333/0001-81"
CNPJ_ALFA = "12.ABC.345/01DE-35"


def signup_payload(**over):
    return {"store_name": "Mercado Teste", "owner_name": "Dono", "email": "dono@teste.com", "password": "senha-forte-1", **over}


def onboarding_payload(**over):
    base = {
        "owner_name": "Maria Souza", "cpf": CPF, "phone": "(11) 91234-5678", "has_cnpj": False,
        "store_name": "Mercadinho da Maria", "segment": "mercado", "cep": "01001-000", "street": "Rua A",
        "street_number": "10", "district": "Centro", "city": "São Paulo", "state": "sp",
        "size": "mei", "register_count": 2,
    }
    return {**base, **over}


def com_cnpj(**over):
    return onboarding_payload(has_cnpj=True, cnpj=CNPJ, legal_name="Maria Souza Comércio Ltda", tax_regime="simples_nacional", **over)


def new_store(client, email="outro@teste.com", store_name="Outra Loja"):
    r = client.post("/auth/signup", json=signup_payload(email=email, store_name=store_name))
    assert r.status_code == 201, r.text
    return Api(client, r.json()["access_token"])


def db_user(user_id):
    with SessionLocal() as db:
        return db.get(User, user_id)


def db_update(model, pk, **fields):
    with SessionLocal() as db:
        row = db.get(model, pk)
        for k, v in fields.items():
            setattr(row, k, v)
        db.commit()


def pin_login(client, store_id, pin, **extra):
    return client.post("/auth/pin", json={"store_id": store_id, "pin": pin, **extra})


# ---------- cadastro ----------
def test_signup_quatro_campos_e_loja_sem_configuracao(client):
    r = client.post("/auth/signup", json=signup_payload())
    assert r.status_code == 201, r.text
    assert r.json()["user"]["role"] == "admin" and r.json()["user"]["name"] == "Dono"
    store = Api(client, r.json()["access_token"]).get("/store")
    assert store["onboarded_at"] is None
    assert client.post("/auth/login", json={"email": "dono@teste.com", "password": "senha-forte-1"}).status_code == 200


def test_signup_recusas(client):
    assert client.post("/auth/signup", json=signup_payload(password="1234567")).status_code == 422  # 7 caracteres
    assert client.post("/auth/signup", json=signup_payload(owner_name="")).status_code == 422
    body = signup_payload()
    del body["owner_name"]
    assert client.post("/auth/signup", json=body).status_code == 422
    assert client.post("/auth/signup", json=signup_payload()).status_code == 201
    assert client.post("/auth/signup", json=signup_payload(store_name="Outra")).status_code == 409


# ---------- documentos ----------
def test_cpf():
    assert format_cpf("52998224725") == CPF
    assert format_cpf(CPF) == CPF
    for bad in ("529.982.247-24", "111.111.111-11", "000.000.000-00", "5299822472", "529982247250", "abc.def.ghi-jk", ""):
        with pytest.raises(ValueError):
            format_cpf(bad)


def test_cnpj_numerico_e_alfanumerico():
    assert format_cnpj("11222333000181") == CNPJ
    assert format_cnpj(CNPJ) == CNPJ
    assert format_cnpj(CNPJ_ALFA) == CNPJ_ALFA
    assert format_cnpj("12abc34501de35") == CNPJ_ALFA
    for bad in ("11.222.333/0001-82", "11.111.111/1111-11", "00.000.000/0000-00", "1122233300018", "12.ABC.345/01DE-34",
                "12.ABC.345/01DE-3A", ""):
        with pytest.raises(ValueError):
            format_cnpj(bad)


def test_parse_document():
    assert parse_document(None) == ("cpf", None)
    assert parse_document("") == ("cpf", None)
    assert parse_document(" .-/ ") == ("cpf", None)
    assert parse_document("52998224725") == ("cpf", CPF)
    assert parse_document("11222333000181") == ("cnpj", CNPJ)
    assert parse_document(CNPJ_ALFA) == ("cnpj", CNPJ_ALFA)
    for bad in ("123", "529.982.247-24", "11.222.333/0001-82"):
        with pytest.raises(ValueError):
            parse_document(bad)


# ---------- configuração da loja ----------
def test_onboarding_com_cnpj(admin):
    s = admin.post("/onboarding", onboarding_payload(has_cnpj=True, cnpj="11222333000181", legal_name="Maria Souza Comércio Ltda",
                                                     tax_regime="simples_nacional", complement="Sala 2"), expect=200).json()
    assert s["doc_type"] == "cnpj" and s["document"] == CNPJ
    assert s["name"] == "Mercadinho da Maria" and s["legal_name"] == "Maria Souza Comércio Ltda"
    assert s["tax_regime"] == "simples_nacional" and s["size"] == "mei" and s["register_count"] == 2
    assert s["segment"] == "mercado" and s["phone"] == "(11) 91234-5678"
    assert s["address"] == "Rua A, 10, Sala 2, Centro, São Paulo - SP, 01001-000"
    assert s["onboarded_at"]
    assert admin.get("/store")["onboarded_at"]
    assert admin.get("/auth/me")["name"] == "Maria Souza"


def test_onboarding_so_com_cpf_ignora_razao_social_e_regime(admin):
    s = admin.post("/onboarding", onboarding_payload(legal_name="Não deve ficar", tax_regime="lucro_real", cnpj=CNPJ), expect=200).json()
    assert s["doc_type"] == "cpf" and s["document"] == CPF
    assert s["legal_name"] is None and s["tax_regime"] is None
    assert s["address"] == "Rua A, 10, Centro, São Paulo - SP, 01001-000"
    assert s["onboarded_at"]


@pytest.mark.parametrize("over", [
    {"cpf": "529.982.247-24"},
    {"cpf": "111.111.111-11"},
    {"has_cnpj": True, "cnpj": "11.222.333/0001-82", "legal_name": "X Ltda", "tax_regime": "mei"},
    {"has_cnpj": True, "cnpj": None, "legal_name": "X Ltda", "tax_regime": "mei"},
    {"has_cnpj": True, "cnpj": CNPJ, "tax_regime": "mei"},  # sem razão social
    {"has_cnpj": True, "cnpj": CNPJ, "legal_name": "X Ltda"},  # sem regime
    {"cep": "0100-000"},
    {"state": "XX"},
    {"phone": "123"},
    {"phone": "(11) 1234-5678-99"},
], ids=["cpf-digito", "cpf-repetido", "cnpj-digito", "cnpj-ausente", "sem-razao", "sem-regime", "cep", "uf", "tel-curto", "tel-longo"])
def test_onboarding_recusas(admin, over):
    assert admin.post("/onboarding", onboarding_payload(**over)).status_code == 422
    assert admin.get("/store")["onboarded_at"] is None


def test_onboarding_segunda_chamada_409(admin):
    admin.post("/onboarding", onboarding_payload(), expect=200)
    assert admin.post("/onboarding", onboarding_payload(store_name="Outro nome")).status_code == 409
    assert admin.get("/store")["name"] == "Mercadinho da Maria"


def test_onboarding_operador_403(admin, client):
    op, _ = make_user(admin, client, "operador", "4321")
    assert op.post("/onboarding", onboarding_payload()).status_code == 403
    assert admin.get("/store")["onboarded_at"] is None


# ---------- PUT /store ----------
def test_put_store_cpf_vira_cnpj_e_muda_tipo(admin):
    s = admin.put("/store", {"name": "Mercado Teste", "document": "52998224725"}, expect=200).json()
    assert s["doc_type"] == "cpf" and s["document"] == CPF
    s = admin.put("/store", {"name": "Mercado Teste", "document": "11222333000181"}, expect=200).json()
    assert s["doc_type"] == "cnpj" and s["document"] == CNPJ
    s = admin.put("/store", {"name": "Mercado Teste", "document": CNPJ_ALFA}, expect=200).json()
    assert s["doc_type"] == "cnpj" and s["document"] == CNPJ_ALFA


def test_put_store_documento_invalido_so_recusado_quando_muda(admin):
    sid = admin.get("/store")["id"]
    db_update(Store, sid, document="123.antigo", doc_type="cpf")
    # outros campos salvam sem mexer no documento
    assert admin.put("/store", {"name": "Novo Nome"}, expect=200).json()["document"] == "123.antigo"
    # reenviar o mesmo valor inválido também não conta como mudança
    assert admin.put("/store", {"name": "Novo Nome", "document": "123.antigo"}, expect=200).json()["document"] == "123.antigo"
    # trocar por outro inválido é recusado e não grava
    assert admin.put("/store", {"name": "Novo Nome", "document": "999"}).status_code == 422
    assert admin.get("/store")["document"] == "123.antigo"
    assert admin.put("/store", {"name": "Novo Nome", "document": CPF}, expect=200).json()["document"] == CPF


def test_put_store_nao_apaga_campos_nao_enviados(admin):
    admin.post("/onboarding", com_cnpj(), expect=200)
    antes = admin.get("/store")
    s = admin.put("/store", {"name": "Nome Alterado"}, expect=200).json()
    assert s["name"] == "Nome Alterado"
    for k in ("legal_name", "segment", "size", "register_count", "tax_regime", "document", "doc_type", "phone", "address", "onboarded_at"):
        assert s[k] == antes[k] and s[k] is not None, k


# ---------- PIN ----------
def test_pin_identifica_funcionario_so_pelo_pin(admin, client):
    sid = admin.get("/store")["id"]
    u = admin.post("/users", {"name": "Ana", "role": "gerente", "pin": "1357"}, expect=201).json()
    r = pin_login(client, sid, "1357")
    assert r.status_code == 200, r.text
    assert r.json()["user"]["id"] == u["id"] and r.json()["user"]["role"] == "gerente"
    assert pin_login(client, sid, "1358").status_code == 401


def test_mesmo_pin_em_lojas_diferentes(admin, client):
    other = new_store(client)
    ua = admin.post("/users", {"name": "Ana", "role": "operador", "pin": "4321"}, expect=201).json()
    ub = other.post("/users", {"name": "Beto", "role": "operador", "pin": "4321"}, expect=201).json()
    ra = pin_login(client, admin.get("/store")["id"], "4321")
    rb = pin_login(client, other.get("/store")["id"], "4321")
    assert ra.status_code == rb.status_code == 200
    assert ra.json()["user"]["id"] == ua["id"] and rb.json()["user"]["id"] == ub["id"]


def test_pin_repetido_na_mesma_loja_409(admin):
    admin.post("/users", {"name": "Ana", "role": "operador", "pin": "4321"}, expect=201)
    assert admin.post("/users", {"name": "Beto", "role": "operador", "pin": "4321"}).status_code == 409
    b = admin.post("/users", {"name": "Beto", "role": "operador", "pin": "4322"}, expect=201).json()
    assert admin.put(f"/users/{b['id']}", {"name": "Beto", "role": "operador", "pin": "4321"}).status_code == 409
    # manter o próprio PIN não é conflito
    admin.put(f"/users/{b['id']}", {"name": "Beto2", "role": "operador", "pin": "4322"}, expect=200)


def test_pin_repetido_contra_pin_antigo_sem_pin_key(admin):
    a = admin.post("/users", {"name": "Ana", "role": "operador", "pin": "5555"}, expect=201).json()
    db_update(User, a["id"], pin_key=None)
    assert admin.post("/users", {"name": "Beto", "role": "operador", "pin": "5555"}).status_code == 409
    admin.post("/users", {"name": "Beto", "role": "operador", "pin": "5556"}, expect=201)


def test_pin_antigo_entra_e_ganha_pin_key(admin, client):
    sid = admin.get("/store")["id"]
    a = admin.post("/users", {"name": "Ana", "role": "operador", "pin": "5555"}, expect=201).json()
    db_update(User, a["id"], pin_key=None)
    assert db_user(a["id"]).pin_key is None
    r = pin_login(client, sid, "5555")
    assert r.status_code == 200 and r.json()["user"]["id"] == a["id"]
    assert db_user(a["id"]).pin_key
    assert pin_login(client, sid, "5555").status_code == 200  # agora pelo índice


def test_dois_pins_antigos_iguais_409(admin, client):
    sid = admin.get("/store")["id"]
    a = admin.post("/users", {"name": "Ana", "role": "operador", "pin": "5555"}, expect=201).json()
    b = admin.post("/users", {"name": "Beto", "role": "operador", "pin": "6666"}, expect=201).json()
    db_update(User, a["id"], pin_key=None)
    db_update(User, b["id"], pin_key=None, pin_hash=db_user(a["id"]).pin_hash)
    assert pin_login(client, sid, "5555").status_code == 409


def test_pin_unidade_errada_403_e_certa_200(admin, client):
    sid = admin.get("/store")["id"]
    principal = admin.get("/units")[0]["id"]
    filial = admin.post("/units", {"name": "Filial"}, expect=201).json()["id"]
    admin.post("/users", {"name": "Ana", "role": "operador", "pin": "4321", "unit_id": filial}, expect=201)
    assert pin_login(client, sid, "4321", unit_id=principal).status_code == 403
    assert pin_login(client, sid, "4321", unit_id=filial).status_code == 200


def test_pin_de_inativo_nao_entra(admin, client):
    sid = admin.get("/store")["id"]
    u = admin.post("/users", {"name": "Ana", "role": "operador", "pin": "4321"}, expect=201).json()
    assert pin_login(client, sid, "4321").status_code == 200
    admin.put(f"/users/{u['id']}", {"name": "Ana", "role": "operador", "active": False}, expect=200)
    assert pin_login(client, sid, "4321").status_code == 401


def test_pin_bloqueio_apos_cinco_erros_seguidos_e_isolado_por_loja(admin, client):
    sid = admin.get("/store")["id"]
    other = new_store(client)
    other.post("/users", {"name": "Beto", "role": "operador", "pin": "4321"}, expect=201)
    admin.post("/users", {"name": "Ana", "role": "operador", "pin": "4321"}, expect=201)
    for _ in range(5):
        assert pin_login(client, sid, "0000").status_code == 401
    assert pin_login(client, sid, "4321").status_code == 429
    assert pin_login(client, other.get("/store")["id"], "4321").status_code == 200  # outra loja não é afetada


def test_pin_bloqueio_apos_20_erros_no_periodo_com_acertos_no_meio(admin, client):
    sid = admin.get("/store")["id"]
    admin.post("/users", {"name": "Ana", "role": "operador", "pin": "4321"}, expect=201)
    for _ in range(4):  # 4 erros + 1 acerto: nunca chega a 5 erros seguidos
        for _ in range(4):
            assert pin_login(client, sid, "0000").status_code == 401
        assert pin_login(client, sid, "4321").status_code == 200
    for _ in range(4):
        assert pin_login(client, sid, "0000").status_code == 401  # 20º erro do período
    assert pin_login(client, sid, "4321").status_code == 429


@pytest.mark.parametrize("pin", ["123", "1234567", "12a4", ""])
def test_pin_formato_invalido_422(admin, client, pin):
    assert pin_login(client, admin.get("/store")["id"], pin).status_code == 422
    if pin:
        assert admin.post("/users", {"name": "Ana", "role": "operador", "pin": pin}).status_code == 422


def test_terminal_nao_expoe_funcionarios_e_so_lista_unidades_ativas(admin, client):
    sid = admin.get("/store")["id"]
    admin.post("/users", {"name": "Funcionaria Secreta", "role": "operador", "pin": "4321"}, expect=201)
    filial = admin.post("/units", {"name": "Filial"}, expect=201).json()
    antiga = admin.post("/units", {"name": "Depósito Antigo", "kind": "cd"}, expect=201).json()
    admin.put(f"/units/{antiga['id']}", {"name": "Depósito Antigo", "kind": "cd", "active": False}, expect=200)
    r = client.get(f"/auth/terminal/{sid}")  # sem autenticação
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"store_name", "units"} and body["store_name"] == "Mercado Teste"
    assert {u["name"] for u in body["units"]} == {"Loja principal", "Filial"}
    assert filial["id"] in {u["id"] for u in body["units"]}
    assert "Secreta" not in r.text and "dono@teste.com" not in r.text
    assert client.get("/auth/terminal/00000000-0000-0000-0000-000000000000").status_code == 404


# ---------- recuperação de senha ----------
@pytest.fixture
def mails(monkeypatch):
    sent = []
    monkeypatch.setattr(mailer, "send_reset", lambda to, name, link: sent.append((to, name, link)))
    return sent


def token_of(link: str) -> str:
    assert "/redefinir-senha#token=" in link
    return link.split("#token=", 1)[1]


def test_forgot_resposta_igual_para_conta_existente_e_inexistente(admin, client, mails):
    a = client.post("/auth/forgot", json={"email": "dono@teste.com"})
    b = client.post("/auth/forgot", json={"email": "ninguem@teste.com"})
    assert a.status_code == b.status_code == 200
    assert a.json() == b.json() == {"email_configured": False}
    assert [m[0] for m in mails] == ["dono@teste.com"]
    assert client.post("/auth/forgot", json={"email": "DONO@teste.com"}).status_code == 200
    assert len(mails) == 2


def test_forgot_email_configured_acompanha_smtp(admin, client, mails, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "smtp_host", "smtp.exemplo.com")
    assert client.post("/auth/forgot", json={"email": "ninguem@teste.com"}).json() == {"email_configured": True}


def test_reset_troca_senha_e_token_serve_uma_vez(admin, client, mails):
    client.post("/auth/forgot", json={"email": "dono@teste.com"})
    token = token_of(mails[0][2])
    assert client.post("/auth/reset", json={"token": token, "password": "curta"}).status_code == 422
    r = client.post("/auth/reset", json={"token": token, "password": "nova-senha-2"})
    assert r.status_code == 204
    assert client.post("/auth/login", json={"email": "dono@teste.com", "password": "senha-forte-1"}).status_code == 401
    assert client.post("/auth/login", json={"email": "dono@teste.com", "password": "nova-senha-2"}).status_code == 200
    assert client.post("/auth/reset", json={"token": token, "password": "outra-senha-3"}).status_code == 400
    assert client.post("/auth/reset", json={"token": "x" * 43, "password": "outra-senha-3"}).status_code == 400


def test_reset_token_vencido(admin, client, mails):
    client.post("/auth/forgot", json={"email": "dono@teste.com"})
    token = token_of(mails[0][2])
    with SessionLocal() as db:
        row = db.scalars(select(PasswordReset).where(PasswordReset.token_hash == hashlib.sha256(token.encode()).hexdigest())).one()
        row.expires_at = datetime.now(UTC) - timedelta(minutes=1)
        db.commit()
    assert client.post("/auth/reset", json={"token": token, "password": "nova-senha-2"}).status_code == 400
    assert client.post("/auth/login", json={"email": "dono@teste.com", "password": "senha-forte-1"}).status_code == 200


def test_dois_links_usar_um_invalida_o_outro(admin, client, mails):
    client.post("/auth/forgot", json={"email": "dono@teste.com"})
    client.post("/auth/forgot", json={"email": "dono@teste.com"})
    t1, t2 = token_of(mails[0][2]), token_of(mails[1][2])
    assert t1 != t2
    assert client.post("/auth/reset", json={"token": t2, "password": "nova-senha-2"}).status_code == 204
    assert client.post("/auth/reset", json={"token": t1, "password": "outra-senha-3"}).status_code == 400
    assert client.post("/auth/login", json={"email": "dono@teste.com", "password": "nova-senha-2"}).status_code == 200


def test_forgot_no_maximo_tres_por_hora(admin, client, mails):
    for _ in range(5):
        assert client.post("/auth/forgot", json={"email": "dono@teste.com"}).status_code == 200
    assert len(mails) == 3
    with SessionLocal() as db:  # pedidos de mais de 1 hora atrás não contam
        for row in db.scalars(select(PasswordReset)):
            row.created_at = datetime.now(UTC) - timedelta(hours=2)
        db.commit()
    client.post("/auth/forgot", json={"email": "dono@teste.com"})
    assert len(mails) == 4


def test_jwt_anterior_a_troca_de_senha_recebe_401(admin, client, mails):
    me = admin.get("/auth/me")
    s = get_settings()
    now = datetime.now(UTC)
    antigo = jwt.encode({"sub": me["id"], "store": admin.get("/store")["id"], "role": "admin",
                         "iat": now - timedelta(hours=1), "exp": now + timedelta(hours=1)}, s.secret_key, algorithm="HS256")
    h = {"Authorization": f"Bearer {antigo}"}
    assert client.get("/auth/me", headers=h).status_code == 200
    client.post("/auth/forgot", json={"email": "dono@teste.com"})
    assert client.post("/auth/reset", json={"token": token_of(mails[0][2]), "password": "nova-senha-2"}).status_code == 204
    assert client.get("/auth/me", headers=h).status_code == 401
    novo = client.post("/auth/login", json={"email": "dono@teste.com", "password": "nova-senha-2"}).json()["access_token"]
    assert db_user(me["id"]).password_changed_at is not None
    # sessão iniciada depois da troca continua válida
    assert client.get("/auth/me", headers={"Authorization": f"Bearer {novo}"}).status_code == 200


def test_sem_smtp_o_link_sai_no_log(admin, client, caplog, monkeypatch):
    monkeypatch.setattr(logging.getLogger("caixacerto"), "disabled", False)  # o alembic desliga loggers já criados
    with caplog.at_level(logging.WARNING, logger="caixacerto"):
        assert client.post("/auth/forgot", json={"email": "dono@teste.com"}).status_code == 200
    assert any("/redefinir-senha#token=" in r.getMessage() for r in caplog.records)


# ---------- e-mail ----------
class FakeSMTP:
    instances: list = []
    fail = False

    def __init__(self, host, port, timeout=None, context=None):
        if FakeSMTP.fail:
            raise ConnectionRefusedError("sem conexão")
        self.kind = type(self).__name__
        self.host, self.port, self.context = host, port, context
        self.calls = []
        FakeSMTP.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def starttls(self, context=None):
        self.calls.append("starttls")

    def login(self, user, password):
        self.calls.append(("login", user, password))

    def send_message(self, msg):
        self.calls.append(("send", msg))


class FakeSMTPSSL(FakeSMTP):
    pass


@pytest.fixture
def smtp(monkeypatch):
    FakeSMTP.instances, FakeSMTP.fail = [], False
    monkeypatch.setattr(mailer.smtplib, "SMTP", FakeSMTP)
    monkeypatch.setattr(mailer.smtplib, "SMTP_SSL", FakeSMTPSSL)

    def configure(port):
        monkeypatch.setattr(mailer, "get_settings", lambda: SimpleNamespace(
            smtp_host="smtp.exemplo.com", smtp_port=port, smtp_user="user", smtp_password="pw",
            smtp_from="no-reply@exemplo.com", reset_minutes=60))
    return configure


def test_mailer_starttls_na_587(smtp):
    smtp(587)
    mailer.send_reset("dono@teste.com", "Dono", "http://x/redefinir-senha#token=abc")
    (s,) = FakeSMTP.instances
    assert s.kind == "FakeSMTP" and s.port == 587
    assert s.calls[0] == "starttls" and s.calls[1] == ("login", "user", "pw")
    msg = s.calls[2][1]
    assert msg["To"] == "dono@teste.com" and msg["From"] == "no-reply@exemplo.com"
    assert "http://x/redefinir-senha#token=abc" in msg.get_content()


def test_mailer_ssl_na_465(smtp):
    smtp(465)
    mailer.send_reset("dono@teste.com", "Dono", "http://x/link")
    (s,) = FakeSMTP.instances
    assert s.kind == "FakeSMTPSSL" and s.port == 465
    assert "starttls" not in s.calls and s.calls[0] == ("login", "user", "pw") and s.calls[1][0] == "send"


def test_mailer_falha_de_conexao_nao_propaga(smtp):
    smtp(587)
    FakeSMTP.fail = True
    assert mailer.send_reset("dono@teste.com", "Dono", "http://x/link") is None
    assert FakeSMTP.instances == []


def test_mailer_falha_do_smtp_nao_propaga(smtp, monkeypatch):
    smtp(587)

    def boom(self, msg):
        raise mailer.smtplib.SMTPException("recusado")

    monkeypatch.setattr(FakeSMTP, "send_message", boom)
    assert mailer.send_reset("dono@teste.com", "Dono", "http://x/link") is None


# ---------- consultas externas ----------
def fake_get(monkeypatch, status=200, payload=None, exc=None):
    urls = []

    def get(url, **kw):
        urls.append(url)
        if exc:
            raise exc
        return httpx.Response(status, json=payload, request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "get", get)
    return urls


def test_lookup_cep_sucesso(admin, monkeypatch):
    urls = fake_get(monkeypatch, payload={"logradouro": "Praça da Sé", "bairro": "Sé", "localidade": "São Paulo", "uf": "SP"})
    assert admin.get("/lookup/cep/01001-000") == {"street": "Praça da Sé", "district": "Sé", "city": "São Paulo", "state": "SP"}
    assert urls == ["https://viacep.com.br/ws/01001000/json/"]


def test_lookup_cep_invalido_ou_inexistente(admin, monkeypatch):
    fake_get(monkeypatch, payload={"erro": "true"})
    assert admin._r("GET", "/lookup/cep/99999999").status_code == 404
    assert admin._r("GET", "/lookup/cep/123").status_code == 422


def test_lookup_cnpj_sucesso(admin, monkeypatch):
    urls = fake_get(monkeypatch, payload={
        "razao_social": "MARIA SOUZA LTDA", "nome_fantasia": "Mercadinho", "descricao_situacao_cadastral": "ATIVA",
        "opcao_pelo_simples": True, "opcao_pelo_mei": False, "cep": "01001000", "descricao_tipo_de_logradouro": "RUA",
        "logradouro": "A", "numero": "10", "complemento": "", "bairro": "Centro", "municipio": "São Paulo", "uf": "SP"})
    d = admin.get("/lookup/cnpj/11222333000181")
    assert urls == ["https://brasilapi.com.br/api/cnpj/v1/11222333000181"]
    assert d["legal_name"] == "MARIA SOUZA LTDA" and d["trade_name"] == "Mercadinho" and d["tax_regime"] == "simples_nacional"
    assert d["street"] == "RUA A" and d["state"] == "SP" and d["street_number"] == "10"


def test_lookup_cnpj_invalido_422(admin, monkeypatch):
    urls = fake_get(monkeypatch, payload={})
    assert admin._r("GET", "/lookup/cnpj/11222333000182").status_code == 422
    assert urls == []


def test_lookup_404_e_timeout_viram_404_e_502(admin, monkeypatch):
    fake_get(monkeypatch, status=404, payload={"message": "não encontrado"})
    assert admin._r("GET", "/lookup/cnpj/11222333000181").status_code == 404
    assert admin._r("GET", "/lookup/cep/01001000").status_code == 404
    fake_get(monkeypatch, exc=httpx.ConnectTimeout("lento"))
    assert admin._r("GET", "/lookup/cnpj/11222333000181").status_code == 502
    assert admin._r("GET", "/lookup/cep/01001000").status_code == 502
    fake_get(monkeypatch, status=500, payload={})
    assert admin._r("GET", "/lookup/cep/01001000").status_code == 502


def test_lookup_operador_403(admin, client, monkeypatch):
    urls = fake_get(monkeypatch, payload={})
    op, _ = make_user(admin, client, "operador", "4321")
    assert op._r("GET", "/lookup/cep/01001000").status_code == 403
    assert op._r("GET", "/lookup/cnpj/11222333000181").status_code == 403
    assert urls == []
