import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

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
    doc_type: str = Field(default="cpf", pattern="^(cpf|cnpj)$")
    document: str | None = None


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class PinLoginIn(BaseModel):
    user_id: uuid.UUID
    pin: str = Field(pattern=r"^\d{4,8}$")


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
    pin: str | None = Field(default=None, pattern=r"^\d{4,8}$")
    role: Role
    unit_id: uuid.UUID | None = None
    active: bool = True


# ---------- store / units ----------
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


class StoreIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    document: str | None = None
    phone: str | None = None
    address: str | None = None
    pix_key: str | None = None
    timezone: str = "America/Sao_Paulo"
    allow_negative_stock: bool = False
    target_margin: Decimal = Field(default=Decimal("30"), ge=0, le=95)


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


class SaleIn(BaseModel):
    client_ref: str | None = Field(default=None, max_length=64)
    customer_id: uuid.UUID | None = None
    items: list[SaleItemIn] = Field(min_length=1, max_length=500)
    discount: NonNeg = Decimal("0")
    payments: list[PaymentIn] = Field(min_length=1, max_length=6)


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
    def no_fiado(cls, v: PaymentMethod) -> PaymentMethod:
        if v == PaymentMethod.fiado:
            raise ValueError("Recebimento não pode ser em fiado")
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
