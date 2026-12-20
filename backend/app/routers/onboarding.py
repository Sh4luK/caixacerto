from datetime import UTC, datetime

from fastapi import APIRouter, Depends

from ..audit import audit
from ..deps import ADMIN, Ctx
from ..documents import format_cnpj
from ..errors import BusinessError
from ..schemas import OnboardingIn, StoreOut
from ..services import lookup

router = APIRouter(tags=["configuração da loja"])


@router.post("/onboarding", response_model=StoreOut)
def finish_onboarding(data: OnboardingIn, ctx: Ctx = Depends(ADMIN)):
    s, u = ctx.store, ctx.user
    if s.onboarded_at:
        raise BusinessError("A loja já foi configurada; altere em Ajustes", 409)
    u.name, u.document, u.phone = data.owner_name, data.cpf, data.phone
    s.name, s.legal_name, s.phone = data.store_name, data.legal_name, data.phone
    s.doc_type, s.document = ("cnpj", data.cnpj) if data.has_cnpj else ("cpf", data.cpf)
    for k in ("segment", "cep", "street", "street_number", "complement", "district", "city", "state",
              "size", "register_count", "tax_regime"):
        setattr(s, k, getattr(data, k))
    extra = f" {data.complement}," if data.complement else ""
    s.address = f"{data.street}, {data.street_number},{extra} {data.district}, {data.city} - {data.state}, {data.cep}"[:255]
    s.onboarded_at = datetime.now(UTC)
    audit(ctx, "configurar_loja", "store", s.id)
    ctx.db.commit()
    return s


@router.get("/lookup/cep/{value}")
def lookup_cep(value: str, ctx: Ctx = Depends(ADMIN)):
    number = "".join(c for c in value if c in "0123456789")
    if len(number) != 8:
        raise BusinessError("CEP deve ter 8 números")
    return lookup.cep(number)


@router.get("/lookup/cnpj/{value}")
def lookup_cnpj(value: str, ctx: Ctx = Depends(ADMIN)):
    """`value` sem a barra do CNPJ."""
    try:
        formatted = format_cnpj(value)
    except ValueError as e:
        raise BusinessError(str(e)) from None
    return lookup.cnpj("".join(c for c in formatted if c.isalnum()))
