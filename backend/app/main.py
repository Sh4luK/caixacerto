import logging
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select, text

from .config import get_settings
from .db import SessionLocal
from .models import Store
from .routers import advisor, auth, catalog, onboarding, operations, orders, store
from .services import insights

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("caixacerto")


def refresh_all_insights() -> None:
    with SessionLocal() as db:
        for s in db.scalars(select(Store)).all():
            try:
                res = insights.refresh(db, s)
                db.commit()
                log.info("AssessorIA atualizada para %s: %s", s.name, res)
            except Exception:
                db.rollback()
                log.exception("Falha ao atualizar recomendações da loja %s", s.id)


def _scheduler(stop: threading.Event, minutes: int) -> None:
    stop.wait(5)  # deixa a API subir antes da primeira análise
    while not stop.is_set():
        refresh_all_insights()
        stop.wait(minutes * 60)


@asynccontextmanager
async def lifespan(app: FastAPI):
    stop = threading.Event()
    s = get_settings()
    t = None
    if s.insights_refresh_minutes > 0:
        t = threading.Thread(target=_scheduler, args=(stop, s.insights_refresh_minutes), daemon=True, name="assessora")
        t.start()
    yield
    stop.set()


app = FastAPI(title="Caixa Certo + AssessorIA", version="1.0.0", lifespan=lifespan, root_path="/api")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in get_settings().cors_origins.split(",") if o.strip()],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
for r in (auth.router, onboarding.router, store.router, catalog.router, operations.router, orders.router, advisor.router):
    app.include_router(r)


@app.get("/health", tags=["infra"])
def health():
    with SessionLocal() as db:
        db.execute(text("select 1"))
    return {"status": "ok"}
