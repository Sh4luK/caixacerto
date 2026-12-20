import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select

from ..audit import audit
from ..deps import ADMIN, ANY, Ctx
from ..documents import parse_document
from ..errors import BusinessError, not_found
from ..models import Role, Unit, User
from ..schemas import StoreIn, StoreOut, UnitIn, UnitOut, UserIn, UserOut
from ..security import hash_secret, pin_key, verify_secret
from .auth import user_out

router = APIRouter(tags=["loja"])


@router.get("/store", response_model=StoreOut)
def get_store(ctx: Ctx = Depends(ANY)):
    return ctx.store


@router.put("/store", response_model=StoreOut)
def update_store(data: StoreIn, ctx: Ctx = Depends(ADMIN)):
    changes = data.model_dump(exclude_unset=True)
    if "document" in changes and changes["document"] != ctx.store.document:
        try:
            ctx.store.doc_type, changes["document"] = parse_document(changes["document"])
        except ValueError as e:
            raise BusinessError(str(e)) from None
    for k, v in changes.items():
        setattr(ctx.store, k, v)
    audit(ctx, "atualizar_loja", "store", ctx.store.id)
    ctx.db.commit()
    return ctx.store


@router.get("/units", response_model=list[UnitOut])
def list_units(ctx: Ctx = Depends(ANY)):
    return ctx.db.scalars(select(Unit).where(Unit.store_id == ctx.store_id).order_by(Unit.created_at)).all()


@router.post("/units", response_model=UnitOut, status_code=201)
def create_unit(data: UnitIn, ctx: Ctx = Depends(ADMIN)):
    u = Unit(store_id=ctx.store_id, **data.model_dump())
    ctx.db.add(u)
    audit(ctx, "criar_unidade", "unit", None, name=data.name)
    ctx.db.commit()
    return u


@router.put("/units/{unit_id}", response_model=UnitOut)
def update_unit(unit_id: uuid.UUID, data: UnitIn, ctx: Ctx = Depends(ADMIN)):
    u = ctx.db.get(Unit, unit_id)
    if not u or u.store_id != ctx.store_id:
        raise not_found("Unidade")
    if not data.active:
        remaining = ctx.db.scalar(select(func.count(Unit.id)).where(Unit.store_id == ctx.store_id, Unit.active, Unit.id != u.id))
        if not remaining:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "É preciso manter ao menos uma unidade ativa")
    for k, v in data.model_dump().items():
        setattr(u, k, v)
    ctx.db.commit()
    return u


@router.get("/users", response_model=list[UserOut])
def list_users(ctx: Ctx = Depends(ADMIN)):
    return [user_out(u) for u in ctx.db.scalars(select(User).where(User.store_id == ctx.store_id).order_by(User.name))]


def _apply_user(ctx: Ctx, u: User, data: UserIn) -> None:
    if data.email:
        clash = ctx.db.scalar(select(User.id).where(func.lower(User.email) == data.email.lower(), User.id != u.id))
        if clash:
            raise HTTPException(status.HTTP_409_CONFLICT, "E-mail já em uso")
    if data.unit_id:
        unit = ctx.db.get(Unit, data.unit_id)
        if not unit or unit.store_id != ctx.store_id:
            raise not_found("Unidade")
    u.name, u.role, u.unit_id, u.active = data.name, data.role, data.unit_id, data.active
    u.email = data.email.lower() if data.email else None
    if data.password:
        u.password_hash = hash_secret(data.password)
        if u.id != ctx.user.id:
            u.password_changed_at = datetime.now(UTC)
    if data.pin:
        key = pin_key(ctx.store_id, data.pin)
        others = ctx.db.scalars(select(User).where(User.store_id == ctx.store_id, User.pin_hash.is_not(None), User.id != u.id))
        # pin_key nulo = PIN anterior ao índice, só dá para comparar pelo hash
        if any(o.pin_key == key if o.pin_key else verify_secret(data.pin, o.pin_hash) for o in others):
            raise HTTPException(status.HTTP_409_CONFLICT, "Este PIN já é de outro funcionário; escolha outro")
        u.pin_hash, u.pin_key = hash_secret(data.pin), key


@router.post("/users", response_model=UserOut, status_code=201)
def create_user(data: UserIn, ctx: Ctx = Depends(ADMIN)):
    if not data.pin and not (data.email and data.password):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Informe um PIN ou e-mail e senha")
    u = User(store_id=ctx.store_id, name=data.name, role=data.role)
    _apply_user(ctx, u, data)
    ctx.db.add(u)
    ctx.db.flush()
    audit(ctx, "criar_usuario", "user", u.id, role=data.role.value)
    ctx.db.commit()
    return user_out(u)


@router.put("/users/{user_id}", response_model=UserOut)
def update_user(user_id: uuid.UUID, data: UserIn, ctx: Ctx = Depends(ADMIN)):
    u = ctx.db.get(User, user_id)
    if not u or u.store_id != ctx.store_id:
        raise not_found("Usuário")
    if u.id == ctx.user.id and (data.role != Role.admin or not data.active):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Você não pode rebaixar ou desativar a si mesmo")
    _apply_user(ctx, u, data)
    audit(ctx, "atualizar_usuario", "user", u.id, role=data.role.value, active=data.active)
    ctx.db.commit()
    return user_out(u)
