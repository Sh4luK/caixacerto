import csv
import io
import uuid
from decimal import Decimal, InvalidOperation

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError

from ..audit import audit
from ..deps import ANY, MANAGER, Ctx
from ..errors import not_found
from ..models import Credit, CreditStatus, Customer, CustomerPayment, MovementKind, Product, Sale, Supplier
from ..schemas import (
    CustomerIn,
    CustomerOut,
    CustomerPaymentIn,
    ProductIn,
    ProductOut,
    SupplierIn,
    SupplierOut,
)
from ..services import credit as credit_svc
from ..services.money import money
from ..services.stock import apply_movement, effective_price, lock_stock, stock_map
from ..services.timeutil import store_today

router = APIRouter(tags=["cadastros"])


# ------------------------------------------------------------------ produtos
def product_out(p: Product, stock: Decimal, today) -> ProductOut:
    price = effective_price(p, today)
    return ProductOut(
        **{k: getattr(p, k) for k in (
            "id", "name", "barcode", "sku", "brand", "category", "measure", "cost", "price", "promo_price",
            "promo_until", "min_stock", "max_stock", "expiry_date", "ncm", "supplier_id", "active", "notes",
        )},
        effective_price=price,
        supplier_name=p.supplier.name if p.supplier else None,
        stock=stock,
        margin_pct=((price - p.cost) / price * 100).quantize(Decimal("0.1")) if price > 0 else None,
    )


def _get_product(ctx: Ctx, pid: uuid.UUID) -> Product:
    p = ctx.db.get(Product, pid)
    if not p or p.store_id != ctx.store_id:
        raise not_found("Produto")
    return p


@router.get("/products", response_model=list[ProductOut])
def list_products(
    q: str | None = None, category: str | None = None, active: bool | None = None,
    limit: int = Query(500, le=2000), ctx: Ctx = Depends(ANY),
):
    stmt = select(Product).where(Product.store_id == ctx.store_id)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Product.name.ilike(like), Product.brand.ilike(like), Product.barcode == q.strip(), Product.sku == q.strip()))
    if category:
        stmt = stmt.where(Product.category == category)
    if active is not None:
        stmt = stmt.where(Product.active == active)
    products = list(ctx.db.scalars(stmt.order_by(Product.name).limit(limit)))
    stocks = stock_map(ctx.db, ctx.unit.id, [p.id for p in products])
    today = store_today(ctx.store.timezone)
    return [product_out(p, stocks.get(p.id, Decimal("0")), today) for p in products]


@router.get("/products/barcode/{code}", response_model=ProductOut)
def by_barcode(code: str, ctx: Ctx = Depends(ANY)):
    p = ctx.db.scalars(select(Product).where(Product.store_id == ctx.store_id, Product.barcode == code)).first()
    if not p:
        raise not_found("Produto")
    return product_out(p, stock_map(ctx.db, ctx.unit.id, [p.id]).get(p.id, Decimal("0")), store_today(ctx.store.timezone))


@router.get("/products/categories", response_model=list[str])
def categories(ctx: Ctx = Depends(ANY)):
    return list(ctx.db.scalars(select(Product.category).where(Product.store_id == ctx.store_id).distinct().order_by(Product.category)))


def _validate_product(ctx: Ctx, data: ProductIn) -> None:
    if data.promo_price is not None and data.promo_price >= data.price:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Preço promocional deve ser menor que o preço normal")
    if data.supplier_id:
        s = ctx.db.get(Supplier, data.supplier_id)
        if not s or s.store_id != ctx.store_id:
            raise not_found("Fornecedor")


@router.post("/products", response_model=ProductOut, status_code=201)
def create_product(data: ProductIn, ctx: Ctx = Depends(MANAGER)):
    _validate_product(ctx, data)
    values = data.model_dump(exclude={"initial_stock"})
    p = Product(store_id=ctx.store_id, **values)
    ctx.db.add(p)
    try:
        ctx.db.flush()
    except IntegrityError:
        ctx.db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Código de barras já cadastrado") from None
    if data.initial_stock:
        st = lock_stock(ctx.db, ctx.store_id, ctx.unit.id, [p.id])[p.id]
        apply_movement(ctx.db, st, data.initial_stock, MovementKind.entrada, user_id=ctx.user.id,
                       allow_negative=False, note="Estoque inicial", unit_cost=p.cost)
    audit(ctx, "criar_produto", "product", p.id, name=p.name)
    ctx.db.commit()
    ctx.db.refresh(p)
    return product_out(p, data.initial_stock or Decimal("0"), store_today(ctx.store.timezone))


@router.put("/products/{pid}", response_model=ProductOut)
def update_product(pid: uuid.UUID, data: ProductIn, ctx: Ctx = Depends(MANAGER)):
    p = _get_product(ctx, pid)
    _validate_product(ctx, data)
    before = {"price": str(p.price), "cost": str(p.cost)}
    for k, v in data.model_dump(exclude={"initial_stock"}).items():
        setattr(p, k, v)
    try:
        ctx.db.flush()
    except IntegrityError:
        ctx.db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Código de barras já cadastrado") from None
    if before["price"] != str(p.price) or before["cost"] != str(p.cost):
        audit(ctx, "alterar_preco", "product", p.id, antes=before, depois={"price": str(p.price), "cost": str(p.cost)})
    ctx.db.commit()
    ctx.db.refresh(p)
    return product_out(p, stock_map(ctx.db, ctx.unit.id, [p.id]).get(p.id, Decimal("0")), store_today(ctx.store.timezone))


@router.get("/products/export.csv")
def export_products(ctx: Ctx = Depends(MANAGER)):
    products = list(ctx.db.scalars(select(Product).where(Product.store_id == ctx.store_id).order_by(Product.name)))
    stocks = stock_map(ctx.db, ctx.unit.id)
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";")
    w.writerow(["nome", "codigo_barras", "marca", "categoria", "unidade", "custo", "preco", "estoque", "estoque_minimo", "ativo"])
    for p in products:
        w.writerow([p.name, p.barcode or "", p.brand or "", p.category, p.measure,
                    str(p.cost).replace(".", ","), str(p.price).replace(".", ","),
                    str(stocks.get(p.id, 0)).replace(".", ","), str(p.min_stock).replace(".", ","), "sim" if p.active else "nao"])
    return StreamingResponse(iter(["\ufeff" + buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": "attachment; filename=produtos.csv"})


def _dec(v: str) -> Decimal:
    """Aceita 12,50 / 12.50 / 1.234,56 sem ambiguidade."""
    v = (v or "").strip().replace("R$", "").replace(" ", "")
    if not v:
        return Decimal("0")
    if "," in v:
        v = v.replace(".", "").replace(",", ".")
    try:
        return Decimal(v)
    except InvalidOperation:
        raise ValueError(f"número inválido: {v}") from None


@router.post("/products/import")
async def import_products(file: UploadFile, ctx: Ctx = Depends(MANAGER)):
    """Importa CSV (; ou ,). Atualiza por código de barras quando existir; senão cria. Linha com erro é rejeitada e reportada."""
    raw = (await file.read()).decode("utf-8-sig", errors="replace")
    dialect = csv.Sniffer().sniff(raw.splitlines()[0] if raw else "nome", delimiters=";,")
    rows = list(csv.DictReader(io.StringIO(raw), dialect=dialect))
    alias = {"nome": "name", "codigo_barras": "barcode", "marca": "brand", "categoria": "category", "unidade": "measure",
             "custo": "cost", "preco": "price", "estoque": "stock", "estoque_minimo": "min_stock", "ativo": "active"}
    created = updated = 0
    errors = []
    for n, row in enumerate(rows, start=2):
        r = {alias.get(k.strip().lower(), k.strip().lower()): (v or "").strip() for k, v in row.items() if k}
        try:
            if not r.get("name"):
                raise ValueError("nome vazio")
            with ctx.db.begin_nested():
                p = None
                if r.get("barcode"):
                    p = ctx.db.scalars(select(Product).where(Product.store_id == ctx.store_id, Product.barcode == r["barcode"])).first()
                is_new = p is None
                if is_new:
                    p = Product(store_id=ctx.store_id)
                    ctx.db.add(p)
                p.name = r["name"]
                p.barcode = r.get("barcode") or None
                p.brand = r.get("brand") or None
                p.category = r.get("category") or "Variados"
                p.measure = r.get("measure") or "un"
                p.cost = money(_dec(r.get("cost", "0")))
                p.price = money(_dec(r.get("price", "0")))
                p.min_stock = _dec(r.get("min_stock", "0"))
                p.active = r.get("active", "sim").lower() not in ("nao", "não", "0", "false")
                ctx.db.flush()
                if r.get("stock"):
                    target = _dec(r["stock"])
                    st = lock_stock(ctx.db, ctx.store_id, ctx.unit.id, [p.id])[p.id]
                    if target != st.quantity:
                        apply_movement(ctx.db, st, target - st.quantity, MovementKind.ajuste, user_id=ctx.user.id,
                                       allow_negative=False, note="Importação CSV", unit_cost=p.cost)
            created += is_new
            updated += not is_new
        except (ValueError, IntegrityError) as e:
            errors.append({"linha": n, "erro": str(e).split("\n")[0]})
    audit(ctx, "importar_produtos", "product", None, criados=created, atualizados=updated, erros=len(errors))
    ctx.db.commit()
    return {"created": created, "updated": updated, "errors": errors}


# ------------------------------------------------------------------ fornecedores
@router.get("/suppliers", response_model=list[SupplierOut])
def list_suppliers(ctx: Ctx = Depends(ANY)):
    return ctx.db.scalars(select(Supplier).where(Supplier.store_id == ctx.store_id).order_by(Supplier.name)).all()


@router.post("/suppliers", response_model=SupplierOut, status_code=201)
def create_supplier(data: SupplierIn, ctx: Ctx = Depends(MANAGER)):
    s = Supplier(store_id=ctx.store_id, **data.model_dump())
    ctx.db.add(s)
    ctx.db.commit()
    return s


@router.put("/suppliers/{sid}", response_model=SupplierOut)
def update_supplier(sid: uuid.UUID, data: SupplierIn, ctx: Ctx = Depends(MANAGER)):
    s = ctx.db.get(Supplier, sid)
    if not s or s.store_id != ctx.store_id:
        raise not_found("Fornecedor")
    for k, v in data.model_dump().items():
        setattr(s, k, v)
    ctx.db.commit()
    return s


# ------------------------------------------------------------------ clientes e fiado
def _get_customer(ctx: Ctx, cid: uuid.UUID) -> Customer:
    c = ctx.db.get(Customer, cid)
    if not c or c.store_id != ctx.store_id:
        raise not_found("Cliente")
    return c


@router.get("/customers", response_model=list[CustomerOut])
def list_customers(q: str | None = None, with_debt: bool = False, ctx: Ctx = Depends(ANY)):
    stmt = select(Customer).where(Customer.store_id == ctx.store_id)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Customer.name.ilike(like), Customer.phone.ilike(like), Customer.document == q.strip()))
    bal = credit_svc.balances(ctx.db, ctx.store_id)
    out = []
    for c in ctx.db.scalars(stmt.order_by(Customer.name).limit(1000)):
        b, oldest = bal.get(c.id, (Decimal("0"), None))
        if with_debt and b <= 0:
            continue
        o = CustomerOut.model_validate(c)
        o.balance, o.oldest_open = b, oldest
        out.append(o)
    return out


@router.post("/customers", response_model=CustomerOut, status_code=201)
def create_customer(data: CustomerIn, ctx: Ctx = Depends(ANY)):
    if ctx.user.role.value == "operador" and data.credit_limit > 0:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Somente gerente ou administrador define limite de fiado")
    c = Customer(store_id=ctx.store_id, **data.model_dump())
    ctx.db.add(c)
    ctx.db.commit()
    return CustomerOut.model_validate(c)


@router.put("/customers/{cid}", response_model=CustomerOut)
def update_customer(cid: uuid.UUID, data: CustomerIn, ctx: Ctx = Depends(MANAGER)):
    c = _get_customer(ctx, cid)
    if c.credit_limit != data.credit_limit:
        audit(ctx, "alterar_limite_fiado", "customer", c.id, antes=str(c.credit_limit), depois=str(data.credit_limit))
    for k, v in data.model_dump().items():
        setattr(c, k, v)
    ctx.db.commit()
    o = CustomerOut.model_validate(c)
    o.balance = credit_svc.open_balance(ctx.db, c.id)
    return o


@router.get("/customers/{cid}/statement")
def statement(cid: uuid.UUID, ctx: Ctx = Depends(ANY)):
    c = _get_customer(ctx, cid)
    credits = ctx.db.execute(
        select(Credit, Sale.number).outerjoin(Sale, Sale.id == Credit.sale_id)
        .where(Credit.customer_id == c.id).order_by(Credit.created_at.desc()).limit(200)
    ).all()
    payments = ctx.db.scalars(
        select(CustomerPayment).where(CustomerPayment.customer_id == c.id).order_by(CustomerPayment.created_at.desc()).limit(200)
    ).all()
    return {
        "customer": CustomerOut.model_validate(c),
        "balance": credit_svc.open_balance(ctx.db, c.id),
        "credits": [
            {"id": str(cr.id), "sale_number": num, "amount": cr.amount, "paid_amount": cr.paid_amount,
             "status": cr.status.value, "due_date": cr.due_date, "created_at": cr.created_at}
            for cr, num in credits
        ],
        "payments": [
            {"id": str(p.id), "amount": p.amount, "method": p.method.value, "created_at": p.created_at} for p in payments
        ],
    }


@router.post("/customers/{cid}/payments")
def receive_payment(cid: uuid.UUID, data: CustomerPaymentIn, ctx: Ctx = Depends(ANY)):
    c = _get_customer(ctx, cid)
    ctx.db.execute(select(Customer.id).where(Customer.id == c.id).with_for_update())
    res = credit_svc.receive(ctx.db, c, data.amount, data.method, ctx.unit.id, ctx.user.id)
    audit(ctx, "receber_fiado", "customer", c.id, valor=str(data.amount), forma=data.method.value)
    ctx.db.commit()
    return res


@router.get("/credits/open")
def open_credits(ctx: Ctx = Depends(ANY)):
    rows = ctx.db.execute(
        select(Credit, Customer.name, Sale.number).join(Customer, Customer.id == Credit.customer_id)
        .outerjoin(Sale, Sale.id == Credit.sale_id)
        .where(Credit.store_id == ctx.store_id, Credit.status == CreditStatus.aberto).order_by(Credit.created_at)
    ).all()
    return [
        {"id": str(cr.id), "customer_id": str(cr.customer_id), "customer_name": name, "sale_number": num,
         "amount": cr.amount, "paid_amount": cr.paid_amount, "open": cr.amount - cr.paid_amount,
         "due_date": cr.due_date, "created_at": cr.created_at}
        for cr, name, num in rows
    ]
