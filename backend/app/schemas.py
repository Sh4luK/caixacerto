import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from .documents import format_cnpj, format_cpf
from .models import PaymentMethod, Role

Pos = Annotated[Decimal, Field(gt=0, max_digits=14, decimal_places=3)]
NonNeg = Annotated[Decimal, Field(ge=0, max_digits=14, decimal_places=2)]


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- auth ----------
class SignupIn(BaseModel):
    store_name: str = Field(min_length=2, max_length=120)
    owner_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class PinLoginIn(BaseModel):
    """O PIN é único na loja, então basta ele para achar o funcionário."""
    store_id: uuid.UUID
    pin: str = Field(pattern=r"^[0-9]{4,6}$")
    unit_id: uuid.UUID | None = None


class ForgotIn(BaseModel):
    email: EmailStr


class ForgotOut(BaseModel):
    email_configured: bool  # não revela se o e-mail existe


class ResetIn(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(min_length=8, max_length=128)


class TerminalOut(BaseModel):
    store_name: str
    units: list["UnitOut"]


class TokenOut(BaseModel):
    access_token: str
    user: "UserOut"


class UserOut(ORM):
    id: uuid.UUID
    name: str
    email: str | None
    role: Role
    unit_id: uuid.UUID | None
    active: bool
    has_pin: bool = False


class UserIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr | None = None
    password: str | None = Field(default=None, min_length=8, max_length=128)
    pin: str | None = Field(default=None, pattern=r"^[0-9]{4,6}$")
    role: Role
    unit_id: uuid.UUID | None = None
    active: bool = True


# ---------- store / units ----------
Segment = Literal["mercado", "padaria", "hortifruti", "conveniencia", "acougue", "bebidas", "outro"]
StoreSize = Literal["mei", "me", "pequena", "media"]
TaxRegime = Literal["mei", "simples_nacional", "lucro_presumido", "lucro_real"]


class StoreOut(ORM):
    id: uuid.UUID
    name: str
    doc_type: str
    document: str | None
    phone: str | None
    address: str | None
    pix_key: str | None
    timezone: str
    allow_negative_stock: bool
    target_margin: Decimal
    legal_name: str | None
    segment: str | None
    size: str | None
    register_count: int | None
    tax_regime: str | None
    onboarded_at: datetime | None


class StoreIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    document: str | None = None
    phone: str | None = None
    address: str | None = None
    pix_key: str | None = None
    timezone: str = "America/Sao_Paulo"
    allow_negative_stock: bool = False
    target_margin: Decimal = Field(default=Decimal("30"), ge=0, le=95)
    legal_name: str | None = Field(default=None, max_length=160)
    segment: Segment | None = None
    size: StoreSize | None = None
    register_count: int | None = Field(default=None, ge=1, le=99)
    tax_regime: TaxRegime | None = None


UFS = {"AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI",
       "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"}


class OnboardingIn(BaseModel):
    """Configuração da loja depois de criar a conta (responsável, negócio, endereço e operação)."""
    model_config = ConfigDict(str_strip_whitespace=True)

    owner_name: str = Field(min_length=2, max_length=120)
    cpf: str
    phone: str = Field(max_length=30)
    has_cnpj: bool
    cnpj: str | None = None
    store_name: str = Field(min_length=2, max_length=120)  # nome fantasia ou nome do negócio
    legal_name: str | None = Field(default=None, max_length=160)
    segment: Segment
    cep: str
    street: str = Field(min_length=1, max_length=120)
    street_number: str = Field(min_length=1, max_length=10)
    complement: str | None = Field(default=None, max_length=60)
    district: str = Field(min_length=1, max_length=80)
    city: str = Field(min_length=1, max_length=80)
    state: str
    size: StoreSize
    register_count: int = Field(ge=1, le=99)
    tax_regime: TaxRegime | None = None

    @field_validator("cpf")
    @classmethod
    def _cpf(cls, v: str) -> str:
        return format_cpf(v)

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        if len([c for c in v if c in "0123456789"]) not in (10, 11):
            raise ValueError("Informe o telefone com DDD")
        return v

    @field_validator("cep")
    @classmethod
    def _cep(cls, v: str) -> str:
        n = "".join(c for c in v if c in "0123456789")
        if len(n) != 8:
            raise ValueError("CEP deve ter 8 números")
        return f"{n[:5]}-{n[5:]}"

    @field_validator("state")
    @classmethod
    def _state(cls, v: str) -> str:
        if v.upper() not in UFS:
            raise ValueError("UF inválida")
        return v.upper()

    @model_validator(mode="after")
    def _business(self):
        if self.has_cnpj:
            self.cnpj = format_cnpj(self.cnpj or "")
            if not self.legal_name:
                raise ValueError("Informe a razão social")
            if not self.tax_regime:
                raise ValueError("Informe o regime tributário")
        else:
            self.cnpj = self.legal_name = self.tax_regime = None
        return self


class UnitOut(ORM):
    id: uuid.UUID
    name: str
    kind: str
    active: bool


class UnitIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    kind: str = Field(default="loja", pattern="^(loja|cd)$")
    active: bool = True


# ---------- cadastro ----------
class SupplierIn(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    phone: str | None = None
    email: EmailStr | None = None
    category: str | None = None
    lead_time_days: int = Field(default=3, ge=0, le=90)


class SupplierOut(ORM):
    id: uuid.UUID
    name: str
    phone: str | None
    email: str | None
    category: str | None
    lead_time_days: int


class ProductIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    barcode: str | None = Field(default=None, max_length=40)
    sku: str | None = None
    brand: str | None = None
    category: str = "Variados"
    measure: str = Field(default="un", max_length=10)
    cost: NonNeg = Decimal("0")
    price: NonNeg = Decimal("0")
    promo_price: NonNeg | None = None
    promo_until: date | None = None
    min_stock: Annotated[Decimal, Field(ge=0)] = Decimal("0")
    max_stock: Annotated[Decimal, Field(ge=0)] | None = None
    expiry_date: date | None = None
    ncm: str | None = None
    supplier_id: uuid.UUID | None = None
    active: bool = True
    notes: str | None = None
    initial_stock: Annotated[Decimal, Field(ge=0)] | None = None

    @field_validator("barcode")
    @classmethod
    def blank_barcode(cls, v: str | None) -> str | None:
        return v.strip() or None if v else None


class ProductOut(ORM):
    id: uuid.UUID
    name: str
    barcode: str | None
    sku: str | None
    brand: str | None
    category: str
    measure: str
    cost: Decimal
    price: Decimal
    promo_price: Decimal | None
    promo_until: date | None
    effective_price: Decimal
    min_stock: Decimal
    max_stock: Decimal | None
    expiry_date: date | None
    ncm: str | None
    supplier_id: uuid.UUID | None
    supplier_name: str | None
    active: bool
    notes: str | None
    stock: Decimal
    margin_pct: Decimal | None


class CustomerIn(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    phone: str | None = None
    document: str | None = None
    address: str | None = None
    credit_limit: NonNeg = Decimal("0")
    active: bool = True


class CustomerOut(ORM):
    id: uuid.UUID
    name: str
    phone: str | None
    document: str | None
    address: str | None
    credit_limit: Decimal
    active: bool
    balance: Decimal = Decimal("0")
    oldest_open: date | None = None


# ---------- estoque ----------
class StockAdjustIn(BaseModel):
    product_id: uuid.UUID
    kind: str = Field(pattern="^(entrada|saida|ajuste|perda)$")
    quantity: Annotated[Decimal, Field(ge=0)]  # para "ajuste" é o saldo final contado
    note: str | None = Field(default=None, max_length=255)
    unit_cost: NonNeg | None = None


class StockMovementOut(ORM):
    id: uuid.UUID
    product_id: uuid.UUID
    product_name: str | None = None
    kind: str
    quantity: Decimal
    balance_after: Decimal
    unit_cost: Decimal | None
    reference: str | None
    note: str | None
    user_name: str | None = None
    created_at: datetime


class TransferItemIn(BaseModel):
    product_id: uuid.UUID
    quantity: Pos


class TransferIn(BaseModel):
    from_unit_id: uuid.UUID
    to_unit_id: uuid.UUID
    items: list[TransferItemIn] = Field(min_length=1)
    note: str | None = None


# ---------- vendas ----------
class SaleItemIn(BaseModel):
    product_id: uuid.UUID
    quantity: Pos
    unit_price: NonNeg | None = None  # preço praticado; None = preço vigente


class PaymentIn(BaseModel):
    method: PaymentMethod
    amount: Annotated[Decimal, Field(gt=0, max_digits=14, decimal_places=2)]


BoletoPlan = Literal["10_20_30", "20_25_30"]


class SaleIn(BaseModel):
    client_ref: str | None = Field(default=None, max_length=64)
    customer_id: uuid.UUID | None = None
    items: list[SaleItemIn] = Field(min_length=1, max_length=500)
    discount: NonNeg = Decimal("0")
    payments: list[PaymentIn] = Field(min_length=1, max_length=6)
    boleto_plan: BoletoPlan | None = None  # obrigatório quando há pagamento em boleto


class SaleItemOut(ORM):
    product_id: uuid.UUID
    name: str
    quantity: Decimal
    list_price: Decimal
    unit_price: Decimal
    total: Decimal


class SalePaymentOut(ORM):
    method: PaymentMethod
    amount: Decimal


class BoletoOut(ORM):
    id: uuid.UUID
    sale_id: uuid.UUID
    sale_number: int | None = None
    customer_id: uuid.UUID
    customer_name: str | None = None
    customer_phone: str | None = None
    installment: int
    installments: int
    amount: Decimal
    due_date: date
    status: str
    overdue: bool = False
    digitable_line: str | None
    file_name: str | None
    paid_at: datetime | None


class BoletoUpdateIn(BaseModel):
    digitable_line: str | None = Field(default=None, max_length=80)

    @field_validator("digitable_line")
    @classmethod
    def only_digits(cls, v: str | None) -> str | None:
        digits = "".join(c for c in v or "" if c in "0123456789")
        if digits and len(digits) not in (47, 48):
            raise ValueError("A linha digitável tem 47 ou 48 números")
        return digits or None


class BoletoStatusIn(BaseModel):
    paid: bool


class SaleOut(ORM):
    id: uuid.UUID
    number: int
    status: str
    unit_id: uuid.UUID
    user_id: uuid.UUID
    user_name: str | None = None
    customer_id: uuid.UUID | None
    customer_name: str | None = None
    subtotal: Decimal
    list_subtotal: Decimal
    discount: Decimal
    total: Decimal
    change_given: Decimal
    created_at: datetime
    cancelled_at: datetime | None
    cancel_reason: str | None
    items: list[SaleItemOut]
    payments: list[SalePaymentOut]
    boleto_plan: str | None
    boletos: list[BoletoOut]


# ---------- pedidos do cliente ----------
class OrderIn(BaseModel):
    customer_id: uuid.UUID
    items: list[SaleItemIn] = Field(min_length=1, max_length=500)
    discount: NonNeg = Decimal("0")
    boleto_plan: BoletoPlan | None = None
    note: str | None = Field(default=None, max_length=255)


class OrderToSaleIn(BaseModel):
    """Sem `payments`, o total vai inteiro para boleto."""
    payments: list[PaymentIn] | None = Field(default=None, min_length=1, max_length=6)
    boleto_plan: BoletoPlan | None = None


class OrderItemOut(ORM):
    product_id: uuid.UUID
    name: str
    quantity: Decimal
    unit_price: Decimal
    total: Decimal


class OrderOut(BaseModel):
    id: uuid.UUID
    number: int
    status: str
    customer_id: uuid.UUID
    customer_name: str | None
    user_name: str | None
    sale_id: uuid.UUID | None
    sale_number: int | None
    subtotal: Decimal
    discount: Decimal
    total: Decimal
    boleto_plan: str | None
    note: str | None
    created_at: datetime
    items: list[OrderItemOut]


class CancelIn(BaseModel):
    reason: str = Field(min_length=5, max_length=255)


# ---------- caixa ----------
class CashOpenIn(BaseModel):
    opening_amount: NonNeg


class CashMoveIn(BaseModel):
    kind: str = Field(pattern="^(suprimento|sangria)$")
    amount: Annotated[Decimal, Field(gt=0, max_digits=14, decimal_places=2)]
    note: str | None = Field(default=None, max_length=255)


class CashCloseIn(BaseModel):
    counted_amount: NonNeg
    note: str | None = Field(default=None, max_length=255)


# ---------- fiado ----------
class CustomerPaymentIn(BaseModel):
    amount: Annotated[Decimal, Field(gt=0, max_digits=14, decimal_places=2)]
    method: PaymentMethod = PaymentMethod.dinheiro

    @field_validator("method")
    @classmethod
    def no_credit(cls, v: PaymentMethod) -> PaymentMethod:
        if v in (PaymentMethod.fiado, PaymentMethod.boleto):
            raise ValueError("Recebimento não pode ser em fiado nem boleto")
        return v


# ---------- compras ----------
class PurchaseItemIn(BaseModel):
    product_id: uuid.UUID
    quantity: Pos
    unit_cost: NonNeg


class PurchaseIn(BaseModel):
    supplier_id: uuid.UUID | None = None
    items: list[PurchaseItemIn] = Field(min_length=1)
    note: str | None = None


# ---------- assessora ----------
class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    conversation_id: uuid.UUID | None = None


TokenOut.model_rebuild()
TerminalOut.model_rebuild()
