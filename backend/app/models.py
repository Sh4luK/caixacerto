"""Modelo de dados. Fonte única de verdade no servidor (PostgreSQL).

Decisões que corrigem falhas do sistema anterior:
- Estoque tem UMA representação: `stock` por (produto, unidade). Toda alteração gera `stock_movements`.
- Venda tem UMA representação: `sales` + `sale_items` + `sale_payments`, gravada em transação única.
- Venda não é apagada: é cancelada com estorno de estoque, fiado e caixa.
- Caixa é por turno (`cash_sessions`), diferença = contado - esperado.
- Fiado é razão (`credits` + `customer_payments`), com recebimento parcial e limite aplicado.
"""
import enum
import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base

Money = Numeric(14, 2)
Qty = Numeric(14, 3)
JSONType = JSON().with_variant(JSONB(), "postgresql")


def uuid_pk() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


def fk(target: str, nullable: bool = False, ondelete: str | None = None) -> Mapped:
    return mapped_column(
        UUID(as_uuid=True), ForeignKey(target, ondelete=ondelete), nullable=nullable, index=True
    )


def created_at() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class Role(str, enum.Enum):
    admin = "admin"
    gerente = "gerente"
    operador = "operador"


class PaymentMethod(str, enum.Enum):
    dinheiro = "dinheiro"
    pix = "pix"
    debito = "debito"
    credito = "credito"
    fiado = "fiado"
    boleto = "boleto"


class SaleStatus(str, enum.Enum):
    concluida = "concluida"
    cancelada = "cancelada"


class MovementKind(str, enum.Enum):
    entrada = "entrada"
    saida = "saida"
    ajuste = "ajuste"
    perda = "perda"
    venda = "venda"
    cancelamento = "cancelamento"
    compra = "compra"
    transferencia_saida = "transferencia_saida"
    transferencia_entrada = "transferencia_entrada"


class CashMovementKind(str, enum.Enum):
    suprimento = "suprimento"
    sangria = "sangria"
    recebimento_fiado = "recebimento_fiado"
    estorno = "estorno"


class CreditStatus(str, enum.Enum):
    aberto = "aberto"
    pago = "pago"
    cancelado = "cancelado"


class BoletoStatus(str, enum.Enum):
    aberto = "aberto"
    pago = "pago"
    cancelado = "cancelado"


class OrderStatus(str, enum.Enum):
    aberto = "aberto"
    faturado = "faturado"  # virou venda
    cancelado = "cancelado"


class PurchaseStatus(str, enum.Enum):
    rascunho = "rascunho"
    enviado = "enviado"
    recebido = "recebido"
    cancelado = "cancelado"


class InsightStatus(str, enum.Enum):
    nova = "nova"
    aplicada = "aplicada"
    descartada = "descartada"
    resolvida = "resolvida"


def _enum(e: type[enum.Enum], name: str) -> Enum:
    return Enum(e, name=name, values_callable=lambda x: [m.value for m in x])


class Store(Base):
    __tablename__ = "stores"
    id: Mapped[uuid.UUID] = uuid_pk()
    name: Mapped[str] = mapped_column(String(120))
    doc_type: Mapped[str] = mapped_column(String(4), default="cpf")  # cpf | cnpj
    document: Mapped[str | None] = mapped_column(String(20))
    phone: Mapped[str | None] = mapped_column(String(30))
    address: Mapped[str | None] = mapped_column(String(255))  # linha única usada nos recibos
    legal_name: Mapped[str | None] = mapped_column(String(160))  # razão social
    segment: Mapped[str | None] = mapped_column(String(20))
    cep: Mapped[str | None] = mapped_column(String(9))
    street: Mapped[str | None] = mapped_column(String(120))
    street_number: Mapped[str | None] = mapped_column(String(10))
    complement: Mapped[str | None] = mapped_column(String(60))
    district: Mapped[str | None] = mapped_column(String(80))
    city: Mapped[str | None] = mapped_column(String(80))
    state: Mapped[str | None] = mapped_column(String(2))
    size: Mapped[str | None] = mapped_column(String(10))  # mei | me | pequena | media
    register_count: Mapped[int | None] = mapped_column(Integer)
    tax_regime: Mapped[str | None] = mapped_column(String(20))
    onboarded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # nulo = configuração pendente
    pix_key: Mapped[str | None] = mapped_column(String(120))
    timezone: Mapped[str] = mapped_column(String(64), default="America/Sao_Paulo")
    allow_negative_stock: Mapped[bool] = mapped_column(Boolean, default=False)
    target_margin: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("30.00"))
    sale_seq: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    order_seq: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    created_at: Mapped[datetime] = created_at()


class Unit(Base):
    __tablename__ = "units"
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(10), default="loja")  # loja | cd
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = created_at()


class User(Base):
    __tablename__ = "users"
    __table_args__ = (UniqueConstraint("store_id", "pin_key", name="uq_user_pin"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    unit_id: Mapped[uuid.UUID | None] = fk("units.id", nullable=True, ondelete="SET NULL")
    name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str | None] = mapped_column(String(255), unique=True)
    password_hash: Mapped[str | None] = mapped_column(String(100))
    pin_hash: Mapped[str | None] = mapped_column(String(100))
    pin_key: Mapped[str | None] = mapped_column(String(64))  # HMAC do PIN: acha o funcionário e impede PIN repetido
    document: Mapped[str | None] = mapped_column(String(20))  # CPF do responsável
    phone: Mapped[str | None] = mapped_column(String(30))
    password_changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # derruba sessões anteriores
    role: Mapped[Role] = mapped_column(_enum(Role, "role"))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = created_at()


class PasswordReset(Base):
    __tablename__ = "password_resets"
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = fk("users.id", ondelete="CASCADE")
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = created_at()


class LoginAttempt(Base):
    __tablename__ = "login_attempts"
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID | None] = fk("stores.id", nullable=True, ondelete="CASCADE")
    user_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="CASCADE")
    method: Mapped[str] = mapped_column(String(10))  # senha | pin
    success: Mapped[bool] = mapped_column(Boolean)
    created_at: Mapped[datetime] = created_at()


class Supplier(Base):
    __tablename__ = "suppliers"
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    name: Mapped[str] = mapped_column(String(160))
    phone: Mapped[str | None] = mapped_column(String(30))
    email: Mapped[str | None] = mapped_column(String(255))
    category: Mapped[str | None] = mapped_column(String(80))
    lead_time_days: Mapped[int] = mapped_column(Integer, default=3)
    created_at: Mapped[datetime] = created_at()


class Product(Base):
    __tablename__ = "products"
    __table_args__ = (
        UniqueConstraint("store_id", "barcode", name="uq_product_barcode"),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    supplier_id: Mapped[uuid.UUID | None] = fk("suppliers.id", nullable=True, ondelete="SET NULL")
    name: Mapped[str] = mapped_column(String(160))
    barcode: Mapped[str | None] = mapped_column(String(40))
    sku: Mapped[str | None] = mapped_column(String(40))
    brand: Mapped[str | None] = mapped_column(String(80))
    category: Mapped[str] = mapped_column(String(80), default="Variados")
    measure: Mapped[str] = mapped_column(String(10), default="un")  # un, kg, l, pct, cx...
    cost: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    price: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    promo_price: Mapped[Decimal | None] = mapped_column(Money)
    promo_until: Mapped[date | None] = mapped_column(Date)
    min_stock: Mapped[Decimal] = mapped_column(Qty, default=Decimal("0"))
    max_stock: Mapped[Decimal | None] = mapped_column(Qty)
    expiry_date: Mapped[date | None] = mapped_column(Date)
    ncm: Mapped[str | None] = mapped_column(String(10))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = created_at()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    supplier: Mapped[Supplier | None] = relationship(lazy="joined")


class Stock(Base):
    __tablename__ = "stock"
    __table_args__ = (UniqueConstraint("product_id", "unit_id", name="uq_stock_product_unit"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    product_id: Mapped[uuid.UUID] = fk("products.id", ondelete="CASCADE")
    unit_id: Mapped[uuid.UUID] = fk("units.id", ondelete="CASCADE")
    quantity: Mapped[Decimal] = mapped_column(Qty, default=Decimal("0"))


class StockMovement(Base):
    __tablename__ = "stock_movements"
    __table_args__ = (Index("ix_stock_mov_prod_created", "product_id", "created_at"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    unit_id: Mapped[uuid.UUID] = fk("units.id", ondelete="CASCADE")
    product_id: Mapped[uuid.UUID] = fk("products.id", ondelete="CASCADE")
    user_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    kind: Mapped[MovementKind] = mapped_column(_enum(MovementKind, "movement_kind"))
    quantity: Mapped[Decimal] = mapped_column(Qty)  # com sinal
    balance_after: Mapped[Decimal] = mapped_column(Qty)
    unit_cost: Mapped[Decimal | None] = mapped_column(Money)
    reference: Mapped[str | None] = mapped_column(String(80))
    note: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = created_at()


class Customer(Base):
    __tablename__ = "customers"
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    name: Mapped[str] = mapped_column(String(160))
    phone: Mapped[str | None] = mapped_column(String(30))
    document: Mapped[str | None] = mapped_column(String(20))
    address: Mapped[str | None] = mapped_column(String(255))
    credit_limit: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = created_at()


class CashSession(Base):
    __tablename__ = "cash_sessions"
    __table_args__ = (
        Index(
            "uq_cash_session_open_per_user_unit",
            "unit_id",
            "opened_by",
            unique=True,
            postgresql_where=text("status = 'aberto'"),
        ),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    unit_id: Mapped[uuid.UUID] = fk("units.id", ondelete="CASCADE")
    opened_by: Mapped[uuid.UUID] = fk("users.id")
    closed_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True)
    status: Mapped[str] = mapped_column(String(10), default="aberto")  # aberto | fechado
    opening_amount: Mapped[Decimal] = mapped_column(Money)
    counted_amount: Mapped[Decimal | None] = mapped_column(Money)
    expected_amount: Mapped[Decimal | None] = mapped_column(Money)
    difference: Mapped[Decimal | None] = mapped_column(Money)
    note: Mapped[str | None] = mapped_column(String(255))
    opened_at: Mapped[datetime] = created_at()
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class CashMovement(Base):
    __tablename__ = "cash_movements"
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    session_id: Mapped[uuid.UUID] = fk("cash_sessions.id", ondelete="CASCADE")
    user_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True)
    kind: Mapped[CashMovementKind] = mapped_column(_enum(CashMovementKind, "cash_movement_kind"))
    amount: Mapped[Decimal] = mapped_column(Money)  # sempre positivo; o tipo define o sinal
    reference: Mapped[str | None] = mapped_column(String(80))
    note: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = created_at()


class Sale(Base):
    __tablename__ = "sales"
    __table_args__ = (
        UniqueConstraint("store_id", "client_ref", name="uq_sale_client_ref"),
        UniqueConstraint("store_id", "number", name="uq_sale_number"),
        Index("ix_sales_store_created", "store_id", "created_at"),
    )
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    unit_id: Mapped[uuid.UUID] = fk("units.id")
    user_id: Mapped[uuid.UUID] = fk("users.id")
    customer_id: Mapped[uuid.UUID | None] = fk("customers.id", nullable=True)
    cash_session_id: Mapped[uuid.UUID | None] = fk("cash_sessions.id", nullable=True)
    number: Mapped[int] = mapped_column(Integer)
    client_ref: Mapped[str | None] = mapped_column(String(64))  # idempotência
    status: Mapped[SaleStatus] = mapped_column(
        _enum(SaleStatus, "sale_status"), default=SaleStatus.concluida
    )
    subtotal: Mapped[Decimal] = mapped_column(Money)  # soma dos itens (preço praticado)
    list_subtotal: Mapped[Decimal] = mapped_column(Money)  # soma pelo preço de tabela
    discount: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))  # desconto geral
    total: Mapped[Decimal] = mapped_column(Money)
    cost_total: Mapped[Decimal] = mapped_column(Money)
    change_given: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    boleto_plan: Mapped[str | None] = mapped_column(String(20))  # 10_20_30 | 20_25_30
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancelled_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True)
    cancel_reason: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = created_at()

    items: Mapped[list["SaleItem"]] = relationship(
        back_populates="sale", cascade="all, delete-orphan", lazy="selectin"
    )
    payments: Mapped[list["SalePayment"]] = relationship(
        back_populates="sale", cascade="all, delete-orphan", lazy="selectin"
    )
    boletos: Mapped[list["Boleto"]] = relationship(
        back_populates="sale", cascade="all, delete-orphan", lazy="selectin", order_by="Boleto.installment"
    )


class SaleItem(Base):
    __tablename__ = "sale_items"
    id: Mapped[uuid.UUID] = uuid_pk()
    sale_id: Mapped[uuid.UUID] = fk("sales.id", ondelete="CASCADE")
    product_id: Mapped[uuid.UUID] = fk("products.id")
    name: Mapped[str] = mapped_column(String(160))
    quantity: Mapped[Decimal] = mapped_column(Qty)
    list_price: Mapped[Decimal] = mapped_column(Money)
    unit_price: Mapped[Decimal] = mapped_column(Money)
    unit_cost: Mapped[Decimal] = mapped_column(Money)
    total: Mapped[Decimal] = mapped_column(Money)

    sale: Mapped[Sale] = relationship(back_populates="items")


class SalePayment(Base):
    __tablename__ = "sale_payments"
    id: Mapped[uuid.UUID] = uuid_pk()
    sale_id: Mapped[uuid.UUID] = fk("sales.id", ondelete="CASCADE")
    method: Mapped[PaymentMethod] = mapped_column(_enum(PaymentMethod, "payment_method"))
    amount: Mapped[Decimal] = mapped_column(Money)

    sale: Mapped[Sale] = relationship(back_populates="payments")


class Boleto(Base):
    """Parcela em boleto de uma venda. O título é emitido no banco; aqui ficam o vencimento e o arquivo anexado."""

    __tablename__ = "boletos"
    __table_args__ = (UniqueConstraint("sale_id", "installment", name="uq_boleto_installment"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    sale_id: Mapped[uuid.UUID] = fk("sales.id", ondelete="CASCADE")
    customer_id: Mapped[uuid.UUID] = fk("customers.id")
    installment: Mapped[int] = mapped_column(Integer)
    installments: Mapped[int] = mapped_column(Integer)
    amount: Mapped[Decimal] = mapped_column(Money)
    due_date: Mapped[date] = mapped_column(Date)
    status: Mapped[BoletoStatus] = mapped_column(_enum(BoletoStatus, "boleto_status"), default=BoletoStatus.aberto)
    digitable_line: Mapped[str | None] = mapped_column(String(48))
    file_name: Mapped[str | None] = mapped_column(String(160))
    file_type: Mapped[str | None] = mapped_column(String(40))
    file_data: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    paid_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    created_at: Mapped[datetime] = created_at()

    sale: Mapped[Sale] = relationship(back_populates="boletos")


class CustomerOrder(Base):
    """Pedido do cliente. Não mexe em estoque nem caixa até virar venda."""

    __tablename__ = "customer_orders"
    __table_args__ = (UniqueConstraint("store_id", "number", name="uq_customer_order_number"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    unit_id: Mapped[uuid.UUID] = fk("units.id")
    user_id: Mapped[uuid.UUID] = fk("users.id")
    customer_id: Mapped[uuid.UUID] = fk("customers.id")
    sale_id: Mapped[uuid.UUID | None] = fk("sales.id", nullable=True, ondelete="SET NULL")
    number: Mapped[int] = mapped_column(Integer)
    status: Mapped[OrderStatus] = mapped_column(_enum(OrderStatus, "order_status"), default=OrderStatus.aberto)
    discount: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    boleto_plan: Mapped[str | None] = mapped_column(String(20))  # modalidade combinada com o cliente
    note: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = created_at()

    items: Mapped[list["CustomerOrderItem"]] = relationship(cascade="all, delete-orphan", lazy="selectin")


class CustomerOrderItem(Base):
    __tablename__ = "customer_order_items"
    id: Mapped[uuid.UUID] = uuid_pk()
    order_id: Mapped[uuid.UUID] = fk("customer_orders.id", ondelete="CASCADE")
    product_id: Mapped[uuid.UUID] = fk("products.id")
    name: Mapped[str] = mapped_column(String(160))
    quantity: Mapped[Decimal] = mapped_column(Qty)
    unit_price: Mapped[Decimal] = mapped_column(Money)


class Credit(Base):
    """Fiado: uma dívida por venda. Pagamentos são alocados FIFO."""

    __tablename__ = "credits"
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    customer_id: Mapped[uuid.UUID] = fk("customers.id")
    sale_id: Mapped[uuid.UUID | None] = fk("sales.id", nullable=True)
    amount: Mapped[Decimal] = mapped_column(Money)
    paid_amount: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    status: Mapped[CreditStatus] = mapped_column(
        _enum(CreditStatus, "credit_status"), default=CreditStatus.aberto
    )
    due_date: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = created_at()


class CustomerPayment(Base):
    __tablename__ = "customer_payments"
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    customer_id: Mapped[uuid.UUID] = fk("customers.id")
    user_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True)
    cash_session_id: Mapped[uuid.UUID | None] = fk("cash_sessions.id", nullable=True)
    method: Mapped[PaymentMethod] = mapped_column(_enum(PaymentMethod, "payment_method"))
    amount: Mapped[Decimal] = mapped_column(Money)
    created_at: Mapped[datetime] = created_at()


class Transfer(Base):
    __tablename__ = "transfers"
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    from_unit_id: Mapped[uuid.UUID] = fk("units.id")
    to_unit_id: Mapped[uuid.UUID] = fk("units.id")
    user_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True)
    note: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = created_at()

    items: Mapped[list["TransferItem"]] = relationship(cascade="all, delete-orphan", lazy="selectin")


class TransferItem(Base):
    __tablename__ = "transfer_items"
    id: Mapped[uuid.UUID] = uuid_pk()
    transfer_id: Mapped[uuid.UUID] = fk("transfers.id", ondelete="CASCADE")
    product_id: Mapped[uuid.UUID] = fk("products.id")
    quantity: Mapped[Decimal] = mapped_column(Qty)


class PurchaseOrder(Base):
    __tablename__ = "purchase_orders"
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    unit_id: Mapped[uuid.UUID] = fk("units.id")
    supplier_id: Mapped[uuid.UUID | None] = fk("suppliers.id", nullable=True)
    user_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True)
    status: Mapped[PurchaseStatus] = mapped_column(
        _enum(PurchaseStatus, "purchase_status"), default=PurchaseStatus.rascunho
    )
    source: Mapped[str] = mapped_column(String(20), default="manual")  # manual | assessora
    note: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = created_at()
    received_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    items: Mapped[list["PurchaseItem"]] = relationship(
        cascade="all, delete-orphan", lazy="selectin"
    )


class PurchaseItem(Base):
    __tablename__ = "purchase_items"
    id: Mapped[uuid.UUID] = uuid_pk()
    order_id: Mapped[uuid.UUID] = fk("purchase_orders.id", ondelete="CASCADE")
    product_id: Mapped[uuid.UUID] = fk("products.id")
    quantity: Mapped[Decimal] = mapped_column(Qty)
    unit_cost: Mapped[Decimal] = mapped_column(Money)


class Insight(Base):
    """Recomendação da AssessorIA: diagnóstico + impacto estimado + ação aplicável."""

    __tablename__ = "insights"
    __table_args__ = (UniqueConstraint("store_id", "fingerprint", name="uq_insight_fp"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    unit_id: Mapped[uuid.UUID | None] = fk("units.id", nullable=True, ondelete="CASCADE")
    fingerprint: Mapped[str] = mapped_column(String(200))
    category: Mapped[str] = mapped_column(String(30))  # estoque, margem, fiado, caixa, vendas, equipe
    kind: Mapped[str] = mapped_column(String(40))
    severity: Mapped[str] = mapped_column(String(10))  # alta | media | baixa
    title: Mapped[str] = mapped_column(String(255))
    description: Mapped[str] = mapped_column(Text)
    impact_value: Mapped[Decimal] = mapped_column(Money, default=Decimal("0"))
    impact_label: Mapped[str | None] = mapped_column(String(120))
    action: Mapped[dict | None] = mapped_column(JSONType)
    evidence: Mapped[dict | None] = mapped_column(JSONType)
    status: Mapped[InsightStatus] = mapped_column(
        _enum(InsightStatus, "insight_status"), default=InsightStatus.nova
    )
    created_at: Mapped[datetime] = created_at()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_by: Mapped[uuid.UUID | None] = fk("users.id", nullable=True)


class AdvisorBriefing(Base):
    __tablename__ = "advisor_briefings"
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    unit_id: Mapped[uuid.UUID | None] = fk("units.id", nullable=True, ondelete="CASCADE")
    day: Mapped[date] = mapped_column(Date)
    content: Mapped[str] = mapped_column(Text)
    generated_by: Mapped[str] = mapped_column(String(20))  # ia | regras | simulado
    created_at: Mapped[datetime] = created_at()


class AdvisorConversation(Base):
    __tablename__ = "advisor_conversations"
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    user_id: Mapped[uuid.UUID] = fk("users.id", ondelete="CASCADE")
    unit_id: Mapped[uuid.UUID | None] = fk("units.id", nullable=True, ondelete="CASCADE")
    title: Mapped[str] = mapped_column(String(160))
    # Lista de mensagens no formato da API (inclui blocos tool_use/tool_result).
    messages: Mapped[list] = mapped_column(JSONType, default=list)
    created_at: Mapped[datetime] = created_at()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class AuditLog(Base):
    __tablename__ = "audit_log"
    id: Mapped[uuid.UUID] = uuid_pk()
    store_id: Mapped[uuid.UUID] = fk("stores.id", ondelete="CASCADE")
    user_id: Mapped[uuid.UUID | None] = fk("users.id", nullable=True, ondelete="SET NULL")
    action: Mapped[str] = mapped_column(String(60))
    entity: Mapped[str] = mapped_column(String(40))
    entity_id: Mapped[str | None] = mapped_column(String(64))
    details: Mapped[dict | None] = mapped_column(JSONType)
    created_at: Mapped[datetime] = created_at()
