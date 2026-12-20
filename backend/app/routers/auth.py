import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..deps import current_user
from ..errors import not_found
from ..models import LoginAttempt, PasswordReset, Role, Store, Unit, User
from ..schemas import ForgotIn, ForgotOut, LoginIn, PinLoginIn, ResetIn, SignupIn, TerminalOut, TokenOut, UnitOut, UserOut
from ..security import create_token, hash_secret, pin_key, verify_secret
from ..services import mailer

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
    store = Store(name=data.store_name)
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


@router.post("/forgot", response_model=ForgotOut)
def forgot_password(data: ForgotIn, tasks: BackgroundTasks, db: Session = Depends(get_db)):
    """Responde sempre igual, exista ou não a conta."""
    s = get_settings()
    user = db.scalars(select(User).where(func.lower(User.email) == data.email.lower(), User.active)).first()
    if user:
        hour_ago = datetime.now(UTC) - timedelta(hours=1)
        recent = db.scalar(select(func.count(PasswordReset.id)).where(
            PasswordReset.user_id == user.id, PasswordReset.created_at >= hour_ago))
        if recent < 3:
            token = secrets.token_urlsafe(32)
            db.add(PasswordReset(user_id=user.id, token_hash=hashlib.sha256(token.encode()).hexdigest(),
                                 expires_at=datetime.now(UTC) + timedelta(minutes=s.reset_minutes)))
            db.commit()
            # o token vai no fragmento (#): não chega a logs de servidor nem ao Referer
            tasks.add_task(mailer.send_reset, user.email, user.name, f"{s.app_url.rstrip('/')}/redefinir-senha#token={token}")
    return ForgotOut(email_configured=bool(s.smtp_host))


@router.post("/reset", status_code=204)
def reset_password(data: ResetIn, db: Session = Depends(get_db)):
    now = datetime.now(UTC)
    row = db.scalars(select(PasswordReset).where(
        PasswordReset.token_hash == hashlib.sha256(data.token.encode()).hexdigest(),
        PasswordReset.used_at.is_(None), PasswordReset.expires_at > now).with_for_update()).first()
    user = db.get(User, row.user_id) if row else None
    if not user or not user.active:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Link inválido ou vencido. Peça um novo.")
    user.password_hash, user.password_changed_at = hash_secret(data.password), now
    db.execute(update(PasswordReset).where(PasswordReset.user_id == user.id, PasswordReset.used_at.is_(None)).values(used_at=now))
    db.commit()


@router.get("/terminal/{store_id}", response_model=TerminalOut)
def terminal(store_id: uuid.UUID, db: Session = Depends(get_db)):
    store = db.get(Store, store_id)
    if not store:
        raise not_found("Loja")
    units = db.scalars(select(Unit).where(Unit.store_id == store.id, Unit.active).order_by(Unit.created_at)).all()
    return TerminalOut(store_name=store.name, units=[UnitOut.model_validate(u) for u in units])


def _find_by_pin(db: Session, store_id: uuid.UUID, pin: str) -> User | None:
    staff = select(User).where(User.store_id == store_id, User.active, User.pin_hash.is_not(None))
    user = db.scalars(staff.where(User.pin_key == pin_key(store_id, pin))).first()
    if user:
        return user
    # PINs cadastrados antes do índice: confere pelo hash e indexa no primeiro acesso
    old = [u for u in db.scalars(staff.where(User.pin_key.is_(None))) if verify_secret(pin, u.pin_hash)]
    if len(old) > 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "Há mais de um funcionário com este PIN. Peça ao administrador para trocar.")
    if not old or db.scalar(select(User.id).where(User.store_id == store_id, User.pin_key == pin_key(store_id, pin))):
        return None
    old[0].pin_key = pin_key(store_id, pin)
    return old[0]


@router.post("/pin", response_model=TokenOut)
def pin_login(data: PinLoginIn, db: Session = Depends(get_db)):
    s = get_settings()
    # a trava na loja serializa as tentativas, para o limite valer com pedidos simultâneos
    store = db.get(Store, data.store_id, with_for_update=True)
    if not store:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "PIN inválido")
    since = datetime.now(UTC) - timedelta(minutes=s.pin_lock_minutes)
    recent = db.scalars(
        select(LoginAttempt.success).where(LoginAttempt.store_id == store.id, LoginAttempt.method == "pin", LoginAttempt.created_at >= since)
        .order_by(LoginAttempt.created_at.desc())
    ).all()
    last = recent[: s.pin_max_failures]
    if (len(last) >= s.pin_max_failures and not any(last)) or recent.count(False) >= s.pin_window_failures:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, f"Muitas tentativas. Aguarde {s.pin_lock_minutes} minutos.")
    user = _find_by_pin(db, store.id, data.pin)
    db.add(LoginAttempt(store_id=store.id, user_id=user.id if user else None, method="pin", success=bool(user)))
    db.commit()
    if not user:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "PIN inválido")
    if data.unit_id and user.unit_id and user.unit_id != data.unit_id:
        unit = db.get(Unit, user.unit_id)
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"Seu acesso é da unidade {unit.name}")
    return _token(user)


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return user_out(user)
