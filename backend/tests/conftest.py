import os

import pytest
from sqlalchemy import create_engine, text

TEST_URL = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+psycopg://postgres:postgres@localhost:5432/caixacerto_test"
)
os.environ["DATABASE_URL"] = TEST_URL
os.environ["INSIGHTS_REFRESH_MINUTES"] = "0"
os.environ.setdefault("SECRET_KEY", "test-" + "x" * 40)
os.environ["ANTHROPIC_API_KEY"] = ""
os.environ["SMTP_HOST"] = ""  # nunca enviar e-mail de verdade nos testes
os.environ["ADVISOR_MODEL"] = "claude-opus-5-5"  # o .env local pode estar em modo de teste (fake)


def _ensure_db():
    base, name = TEST_URL.rsplit("/", 1)
    eng = create_engine(base + "/postgres", isolation_level="AUTOCOMMIT")
    with eng.connect() as c:
        if not c.scalar(text("select 1 from pg_database where datname = :n"), {"n": name}):
            c.execute(text(f'create database "{name}"'))
    eng.dispose()


_ensure_db()

from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.db import Base, engine  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def schema():
    cfg = Config(os.path.join(os.path.dirname(__file__), "..", "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(os.path.dirname(__file__), "..", "migrations"))
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")
    yield


@pytest.fixture(autouse=True)
def clean():
    yield
    tables = ", ".join(f'"{t.name}"' for t in Base.metadata.sorted_tables)
    with engine.begin() as c:
        c.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))


@pytest.fixture
def client():
    return TestClient(app)


class Api:
    def __init__(self, client: TestClient, token: str):
        self.c = client
        self.h = {"Authorization": f"Bearer {token}"}

    def _r(self, method, url, expect=None, **kw):
        r = self.c.request(method, "/" + url.lstrip("/"), headers=self.h, **kw)
        if expect is not None:
            assert r.status_code == expect, f"{method} {url}: {r.status_code} {r.text}"
        return r

    def get(self, url, expect=200, **kw):
        return self._r("GET", url, expect, **kw).json()

    def post(self, url, json=None, expect=None, **kw):
        return self._r("POST", url, expect, json=json, **kw)

    def put(self, url, json=None, expect=None, **kw):
        return self._r("PUT", url, expect, json=json, **kw)


@pytest.fixture
def admin(client):
    r = client.post("/auth/signup", json={
        "store_name": "Mercado Teste", "owner_name": "Dono", "email": "dono@teste.com", "password": "senha-forte-1",
    })
    assert r.status_code == 201, r.text
    return Api(client, r.json()["access_token"])


@pytest.fixture
def store_setup(admin):
    sup = admin.post("/suppliers", {"name": "Fornecedor A", "lead_time_days": 3}, expect=201).json()
    arroz = admin.post("/products", {"name": "Arroz 5kg", "barcode": "111", "cost": "20.00", "price": "30.00",
                                     "supplier_id": sup["id"], "initial_stock": "10"}, expect=201).json()
    feijao = admin.post("/products", {"name": "Feijão 1kg", "barcode": "222", "cost": "6.00", "price": "9.00",
                                      "initial_stock": "5"}, expect=201).json()
    tomate = admin.post("/products", {"name": "Tomate", "measure": "kg", "cost": "4.00", "price": "8.00",
                                      "initial_stock": "3.5"}, expect=201).json()
    admin.post("/cash/open", {"opening_amount": "100.00"}, expect=201)
    return {"supplier": sup, "arroz": arroz, "feijao": feijao, "tomate": tomate}


def make_user(admin: Api, client, role: str, pin: str, name: str = "Func"):
    u = admin.post("/users", {"name": name, "role": role, "pin": pin}, expect=201).json()
    r = client.post("/auth/pin", json={"store_id": admin.get("/store")["id"], "pin": pin})
    assert r.status_code == 200, r.text
    return Api(client, r.json()["access_token"]), u
