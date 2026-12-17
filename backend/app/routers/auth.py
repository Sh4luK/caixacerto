import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..deps import current_user
from ..models import LoginAttempt, Role, Store, Unit, User
from ..schemas import LoginIn, PinLoginIn, SignupIn, TokenOut, UserOut
from ..security import create_token, hash_secret, verify_secret

router = APIRouter(prefix="/auth", tags=["auth"])


def user_out(u: User) -> UserOut:
    out = UserOut.model_validate(u)
    out.has_pin = bool(u.pin_hash)
    return out


def _token(u: User) -> TokenOut:
    return TokenOut(access_token=create_token(u.id, u.store_id, u.role.value), user=user_out(u))


@router.post("/signup", response_model=TokenOut, status_code=201)
def signup(data: SignupIn, db: Session = Depends(get_db)):
    if db.scalar(select(User.id).where(func.lower(User.email) == data.email.lower())):
        raise HTTPException(status.HTTP_409_CONFLICT, "E-mail já cadastrado")
    store = Store(name=data.store_name, doc_type=data.doc_type, document=data.document)
    db.add(store)
    db.flush()
    unit = Unit(store_id=store.id, name="Loja principal", kind="loja")
    db.add(unit)
    user = User(
        store_id=store.id, name=data.owner_name, email=data.email.lower(),
        password_hash=hash_secret(data.password), role=Role.admin,
    )
    db.add(user)
    db.commit()
    return _token(user)


@router.post("/login", response_model=TokenOut)
def login(data: LoginIn, db: Session = Depends(get_db)):
    user = db.scalars(select(User).where(func.lower(User.email) == data.email.lower())).first()
    ok = bool(user and user.active and verify_secret(data.password, user.password_hash))
    db.add(LoginAttempt(store_id=user.store_id if user else None, user_id=user.id if user else None, method="senha", success=ok))
    db.commit()
    if not ok:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "E-mail ou senha inválidos")
    return _token(user)


@router.get("/terminal/{store_id}/users")
def terminal_users(store_id: uuid.UUID, db: Session = Depends(get_db)):
    """Lista nomes de funcionários com PIN para a tela de troca de operador."""
    rows = db.scalars(
        select(User).where(User.store_id == store_id, User.active, User.pin_hash.is_not(None)).order_by(User.name)
    )
    return [{"id": str(u.id), "name": u.name, "role": u.role.value} for u in rows]


@router.post("/pin", response_model=TokenOut)
def pin_login(data: PinLoginIn, db: Session = Depends(get_db)):
    s = get_settings()
    user = db.get(User, data.user_id)
    if not user or not user.active or not user.pin_hash:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "PIN inválido")
    since = datetime.now(UTC) - timedelta(minutes=s.pin_lock_minutes)
    recent = db.scalars(
        select(LoginAttempt).where(LoginAttempt.user_id == user.id, LoginAttempt.method == "pin", LoginAttempt.created_at >= since)
        .order_by(LoginAttempt.created_at.desc()).limit(s.pin_max_failures)
    ).all()
    if len(recent) >= s.pin_max_failures and not any(a.success for a in recent):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, f"Muitas tentativas. Aguarde {s.pin_lock_minutes} minutos.")
    ok = verify_secret(data.pin, user.pin_hash)
    db.add(LoginAttempt(store_id=user.store_id, user_id=user.id, method="pin", success=ok))
    db.commit()
    if not ok:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "PIN inválido")
    return _token(user)


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return user_out(user)
