import uuid
from dataclasses import dataclass

import jwt
from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import get_db
from .models import Role, Store, Unit, User
from .security import decode_token

bearer = HTTPBearer(auto_error=False)


@dataclass
class Ctx:
    db: Session
    user: User
    store: Store
    unit: Unit

    @property
    def store_id(self) -> uuid.UUID:
        return self.store.id


def _unauthorized(msg: str = "Sessão inválida ou expirada") -> HTTPException:
    return HTTPException(status.HTTP_401_UNAUTHORIZED, msg)


def current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    if not creds:
        raise _unauthorized()
    try:
        payload = decode_token(creds.credentials)
        user_id = uuid.UUID(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise _unauthorized() from None
    user = db.get(User, user_id)
    if not user or not user.active:
        raise _unauthorized()
    if user.password_changed_at and payload.get("iat", 0) < int(user.password_changed_at.timestamp()):
        raise _unauthorized("Sua senha mudou. Entre de novo.")
    return user


def get_ctx(
    x_unit_id: str | None = Header(default=None),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> Ctx:
    store = db.get(Store, user.store_id)
    unit: Unit | None = None
    # Usuário vinculado a uma unidade fica preso a ela; admin/gerente sem vínculo escolhem.
    requested = user.unit_id or (uuid.UUID(x_unit_id) if x_unit_id else None)
    if requested:
        unit = db.get(Unit, requested)
        if not unit or unit.store_id != store.id or not unit.active:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Unidade inválida")
    else:
        unit = db.scalars(
            select(Unit).where(Unit.store_id == store.id, Unit.active).order_by(Unit.created_at)
        ).first()
        if not unit:
            raise HTTPException(status.HTTP_409_CONFLICT, "Nenhuma unidade ativa cadastrada")
    return Ctx(db=db, user=user, store=store, unit=unit)


def require(*roles: Role):
    allowed = set(roles)

    def dep(ctx: Ctx = Depends(get_ctx)) -> Ctx:
        if ctx.user.role not in allowed:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Acesso restrito ao seu cargo")
        return ctx

    return dep


ANY = require(Role.admin, Role.gerente, Role.operador)
MANAGER = require(Role.admin, Role.gerente)
ADMIN = require(Role.admin)
