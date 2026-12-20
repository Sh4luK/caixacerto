"""Dados de demonstração: 90 dias de operação de um mercado de bairro.

Inclui situações reais para a AssessorIA diagnosticar: rupturas, produto parado, item vendido com
prejuízo, margem baixa, validade próxima, fiado atrasado, diferença de caixa recorrente,
operador com desconto/cancelamento acima da média e produtos em queda.

Uso: python -m app.seed   (só executa se o banco não tiver lojas)
"""
import random
import uuid
from datetime import UTC, date, datetime, time, timedelta
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import func, insert, select

from .db import SessionLocal
from .models import (
    CashMovement,
    CashSession,
    Credit,
    CreditStatus,
    Customer,
    CustomerPayment,
    MovementKind,
    PaymentMethod,
    Product,
    Role,
    Sale,
    SaleItem,
    SalePayment,
    SaleStatus,
    Stock,
    StockMovement,
    Store,
    Supplier,
    Unit,
    User,
)
from .security import hash_secret, pin_key

TZ = "America/Sao_Paulo"
DAYS = 90
C = Decimal("0.01")


def m(v) -> Decimal:
    return Decimal(str(v)).quantize(C, rounding=ROUND_HALF_UP)


SUPPLIERS = [
    ("Atacadão Distribuidora", "11 98888-1001", "Mercearia", 3),
    ("Bebidas Rio Claro", "11 98888-1002", "Bebidas", 2),
    ("Laticínios Serra Verde", "11 98888-1003", "Frios", 2),
    ("Higiene & Limpeza Total", "11 98888-1004", "Limpeza", 5),
    ("Hortifruti Ceasa Leste", "11 98888-1005", "Hortifruti", 1),
    ("Panificadora Pão Nosso", "11 98888-1006", "Padaria", 1),
]

# nome, marca, categoria, unidade, custo, preço, venda/dia (loja principal), fornecedor, flags
PRODUCTS = [
    ("Arroz Tipo 1 5kg", "Camil", "Mercearia", "un", 22.90, 29.90, 6, 0, ""),
    ("Feijão Carioca 1kg", "Kicaldo", "Mercearia", "un", 6.80, 9.49, 9, 0, "rupture"),
    ("Açúcar Refinado 1kg", "União", "Mercearia", "un", 3.90, 5.29, 7, 0, ""),
    ("Café Torrado 500g", "Pilão", "Mercearia", "un", 14.50, 19.90, 6, 0, "risk"),
    ("Óleo de Soja 900ml", "Liza", "Mercearia", "un", 6.20, 8.49, 8, 0, ""),
    ("Macarrão Espaguete 500g", "Renata", "Mercearia", "un", 3.10, 4.79, 7, 0, ""),
    ("Farinha de Trigo 1kg", "Dona Benta", "Mercearia", "un", 4.20, 5.99, 3, 0, ""),
    ("Sal Refinado 1kg", "Cisne", "Mercearia", "un", 1.60, 2.79, 2, 0, ""),
    ("Molho de Tomate 340g", "Pomarola", "Mercearia", "un", 2.40, 3.49, 6, 0, "trend_down"),
    ("Leite Condensado 395g", "Moça", "Mercearia", "un", 5.90, 6.29, 4, 0, "lowmargin"),
    ("Biscoito Recheado 130g", "Trakinas", "Doces", "un", 2.10, 3.49, 8, 0, ""),
    ("Chocolate ao Leite 90g", "Lacta", "Doces", "un", 4.80, 7.49, 5, 0, ""),
    ("Achocolatado 400g", "Nescau", "Mercearia", "un", 7.90, 10.99, 3, 0, ""),
    ("Azeite Extra Virgem 500ml", "Gallo", "Mercearia", "un", 32.00, 44.90, 0.6, 0, ""),
    ("Atum em Lata 170g", "Gomes da Costa", "Mercearia", "un", 7.40, 9.99, 0, 0, "stale"),
    ("Palmito Pupunha 300g", "Hemmer", "Mercearia", "un", 13.20, 18.90, 0, 0, "stale"),
    ("Cerveja Lata 350ml", "Brahma", "Bebidas", "un", 2.85, 3.99, 30, 1, "risk"),
    ("Refrigerante Cola 2L", "Coca-Cola", "Bebidas", "un", 7.60, 10.99, 12, 1, ""),
    ("Refrigerante Guaraná 2L", "Antarctica", "Bebidas", "un", 5.90, 8.49, 8, 1, ""),
    ("Água Mineral 1,5L", "Crystal", "Bebidas", "un", 1.70, 2.99, 10, 1, ""),
    ("Suco de Uva Integral 1L", "Aurora", "Bebidas", "un", 9.80, 14.90, 1.5, 1, "excess"),
    ("Energético 250ml", "Red Bull", "Bebidas", "un", 6.40, 9.90, 3, 1, ""),
    ("Vinho Tinto Suave 750ml", "Sangue de Boi", "Bebidas", "un", 11.50, 16.90, 0, 1, "stale"),
    ("Cachaça 965ml", "51", "Bebidas", "un", 11.90, 15.90, 1, 1, ""),
    ("Leite Integral 1L", "Italac", "Frios", "un", 4.60, 5.19, 18, 2, "lowmargin"),
    ("Iogurte Morango 540g", "Batavo", "Frios", "un", 5.10, 7.49, 4, 2, "expiring"),
    ("Queijo Muçarela kg", "Tirolez", "Frios", "kg", 32.00, 49.90, 2.5, 2, ""),
    ("Presunto Cozido kg", "Sadia", "Frios", "kg", 26.00, 39.90, 1.8, 2, "trend_down"),
    ("Manteiga 200g", "Aviação", "Frios", "un", 10.90, 14.90, 3, 2, ""),
    ("Margarina 500g", "Qualy", "Frios", "un", 6.70, 8.99, 4, 2, ""),
    ("Requeijão 200g", "Catupiry", "Frios", "un", 7.20, 6.99, 3, 2, "loss"),
    ("Ovos Brancos dúzia", "Granja Ouro", "Frios", "dz", 8.90, 12.90, 6, 2, "risk"),
    ("Detergente 500ml", "Ypê", "Limpeza", "un", 1.85, 2.79, 7, 3, ""),
    ("Sabão em Pó 1,6kg", "Omo", "Limpeza", "un", 21.00, 27.90, 2, 3, ""),
    ("Água Sanitária 2L", "Qboa", "Limpeza", "un", 4.10, 5.99, 4, 3, ""),
    ("Amaciante 2L", "Comfort", "Limpeza", "un", 13.90, 19.90, 1.5, 3, ""),
    ("Papel Higiênico 12 rolos", "Neve", "Higiene", "pct", 17.90, 23.90, 4, 3, "rupture"),
    ("Sabonete 85g", "Dove", "Higiene", "un", 2.90, 4.49, 6, 3, ""),
    ("Creme Dental 90g", "Colgate", "Higiene", "un", 3.80, 5.99, 4, 3, ""),
    ("Shampoo 350ml", "Seda", "Higiene", "un", 11.50, 16.90, 1.2, 3, ""),
    ("Desodorante Aerosol", "Rexona", "Higiene", "un", 12.20, 17.90, 1.5, 3, ""),
    ("Esponja Multiuso 4un", "Scotch-Brite", "Limpeza", "pct", 4.30, 6.49, 2, 3, ""),
    ("Tomate kg", None, "Hortifruti", "kg", 4.80, 7.99, 8, 4, ""),
    ("Batata kg", None, "Hortifruti", "kg", 3.90, 6.49, 9, 4, ""),
    ("Cebola kg", None, "Hortifruti", "kg", 3.50, 5.99, 7, 4, ""),
    ("Banana Prata kg", None, "Hortifruti", "kg", 3.60, 6.99, 10, 4, ""),
    ("Maçã Gala kg", None, "Hortifruti", "kg", 7.80, 11.99, 4, 4, "trend_down"),
    ("Alface unidade", None, "Hortifruti", "un", 1.40, 2.99, 6, 4, ""),
    ("Pão Francês kg", "Pão Nosso", "Padaria", "kg", 9.50, 16.90, 12, 5, ""),
    ("Pão de Forma 500g", "Pullman", "Padaria", "un", 6.90, 9.49, 5, 5, "expiring"),
    ("Bolo de Fubá", "Pão Nosso", "Padaria", "un", 8.00, 14.90, 2, 5, ""),
    ("Copo Descartável 200ml 100un", "Copobras", "Descartáveis", "pct", 4.20, 6.99, 2, 0, ""),
    ("Carvão 4kg", "Brasa Forte", "Variados", "pct", 11.00, 17.90, 2, 0, ""),
    ("Pilha AA 2un", "Duracell", "Variados", "pct", 9.90, 14.90, 0.4, 0, ""),
    ("Ração Cães 1kg", "Pedigree", "Variados", "un", 12.50, 17.90, 1, 0, ""),
    ("Fósforo 10 caixas", "Fiat Lux", "Variados", "pct", 3.20, 4.99, 1, 0, ""),
]

CUSTOMERS = [
    ("Dona Maria Aparecida", "11 97777-2001", 400, "debt_old"),
    ("Seu José Ferreira", "11 97777-2002", 300, "regular"),
    ("Ana Paula Souza", "11 97777-2003", 250, "regular"),
    ("Bar do Tonho", "11 97777-2004", 1500, "debt_big"),
    ("Cláudia Ribeiro", "11 97777-2005", 200, "regular"),
    ("Marcos Vinícius", "11 97777-2006", 150, "debt_old"),
    ("Lanchonete Sabor & Cia", "11 97777-2007", 800, "regular"),
    ("Rosângela Lima", "11 97777-2008", 0, "none"),
    ("Fernando Alves", "11 97777-2009", 0, "none"),
    ("Juliana Martins", "11 97777-2010", 0, "none"),
]

HOUR_W = {7: 6, 8: 10, 9: 7, 10: 6, 11: 9, 12: 11, 13: 6, 14: 4, 15: 4, 16: 5, 17: 9, 18: 13, 19: 10, 20: 5}
DOW_F = {0: 0.85, 1: 0.9, 2: 0.95, 3: 1.0, 4: 1.2, 5: 1.45, 6: 0.75}


def run() -> None:
    rnd = random.Random(42)
    tz = ZoneInfo(TZ)
    db = SessionLocal()
    if db.scalar(select(func.count(Store.id))):
        print("Banco já possui dados; seed ignorado.")
        return

    today = datetime.now(tz).date()
    now_local = datetime.now(tz)
    start_day = today - timedelta(days=DAYS - 1)

    store = Store(name="Mercado Bom Preço (demo)", doc_type="cnpj", document="00.000.000/0001-00", phone="11 4000-0000",
                  address="Rua Exemplo, 100 - Centro", timezone=TZ, target_margin=Decimal("28"),
                  segment="mercado", onboarded_at=datetime.now(UTC))
    db.add(store)
    db.flush()

    def pin(value: str) -> dict:
        return {"pin_hash": hash_secret(value), "pin_key": pin_key(store.id, value)}

    u_main = Unit(store_id=store.id, name="Loja Centro", kind="loja")
    u_2 = Unit(store_id=store.id, name="Loja Bairro Novo", kind="loja")
    u_cd = Unit(store_id=store.id, name="Depósito", kind="cd")
    db.add_all([u_main, u_2, u_cd])
    db.flush()
    for u in (u_main, u_2, u_cd):
        u.created_at = datetime.combine(start_day - timedelta(days=30), time(8), tz)

    admin = User(store_id=store.id, name="Roberto (dono)", email="admin@demo.com", password_hash=hash_secret("demo1234"),
                 **pin("9999"), role=Role.admin)
    carla = User(store_id=store.id, name="Carla (gerente)", email="gerente@demo.com", password_hash=hash_secret("demo1234"),
                 **pin("1111"), role=Role.gerente)
    joao = User(store_id=store.id, name="João", **pin("2222"), role=Role.operador, unit_id=u_main.id)
    marina = User(store_id=store.id, name="Marina", **pin("3333"), role=Role.operador, unit_id=u_main.id)
    pedro = User(store_id=store.id, name="Pedro", **pin("4444"), role=Role.operador, unit_id=u_2.id)
    db.add_all([admin, carla, joao, marina, pedro])
    db.flush()

    sups = []
    for name, phone, cat, lead in SUPPLIERS:
        s = Supplier(store_id=store.id, name=name, phone=phone, category=cat, lead_time_days=lead)
        db.add(s)
        sups.append(s)
    db.flush()

    products: list[tuple[Product, float, str]] = []
    for i, (name, brand, cat, meas, cost, price, daily, sup, flags) in enumerate(PRODUCTS):
        p = Product(store_id=store.id, name=name, brand=brand, category=cat, measure=meas, cost=m(cost), price=m(price),
                    barcode=f"789{1000000000 + i:010d}", supplier_id=sups[sup].id,
                    min_stock=Decimal(int(daily * 3)) if daily >= 3 and flags not in ("rupture", "risk") and i % 3 else Decimal("0"),
                    expiry_date=today + timedelta(days=5 if "Iogurte" in name else 4) if flags == "expiring" else None)
        db.add(p)
        products.append((p, daily, flags))
    db.flush()
    for p, _, _ in products:
        p.created_at = datetime.combine(start_day - timedelta(days=60), time(8), tz)

    customers = []
    for name, phone, limit, kind in CUSTOMERS:
        c = Customer(store_id=store.id, name=name, phone=phone, credit_limit=m(limit))
        db.add(c)
        customers.append((c, kind))
    db.flush()
    fiado_customers = [c for c, k in customers if k != "none"]

    # ---------------- vendas
    sales_rows, item_rows, pay_rows, credit_rows = [], [], [], []
    seq = 0
    sessions_rows, cashmov_rows = [], []
    weights_cache = {}

    def weights(day: date):
        key = (day >= today - timedelta(days=6), day >= today - timedelta(days=44))
        if key in weights_cache:
            return weights_cache[key]
        recent7, recent45 = key
        w = []
        for _p, daily, flags in products:
            f = daily
            if flags == "stale" and recent45:
                f = 0
            if flags == "stale" and not recent45:
                f = 0.4
            if flags == "trend_down" and recent7:
                f *= 0.3
            w.append(f)
        weights_cache[key] = w
        return w

    unit_cfg = [
        (u_main, [joao, marina], 1.0),
        (u_2, [pedro], 0.45),
    ]
    for d in range(DAYS):
        day = start_day + timedelta(days=d)
        is_today = day == today
        for unit, ops, factor in unit_cfg:
            for op in ops:
                # turno por operador
                sid = uuid.uuid4()
                opening = m(200)
                opened_at = datetime.combine(day, time(7, 0), tz)
                cash_in = Decimal("0")
                n_tickets = int(rnd.gauss(55, 6) * DOW_F[day.weekday()] * factor / len(ops) * 1.6)
                hours = list(HOUR_W.keys())
                hw = list(HOUR_W.values())
                tickets = []
                for _ in range(n_tickets):
                    h = rnd.choices(hours, hw)[0]
                    ts = datetime.combine(day, time(h, rnd.randint(0, 59), rnd.randint(0, 59)), tz)
                    if is_today and ts > now_local:
                        continue
                    tickets.append(ts)
                tickets.sort()
                w = weights(day)
                for ts in tickets:
                    seq += 1
                    sale_id = uuid.uuid4()
                    n_items = rnd.choices([1, 2, 3, 4, 5, 7], [25, 25, 20, 13, 10, 7])[0]
                    chosen = {}
                    for idx in rnd.choices(range(len(products)), w, k=n_items):
                        chosen[idx] = chosen.get(idx, 0) + 1
                    subtotal = list_sub = cost_total = Decimal("0")
                    discount_item = op is pedro and rnd.random() < 0.35
                    for idx, cnt in chosen.items():
                        p, _, _ = products[idx]
                        if p.measure == "kg":
                            q = Decimal(str(round(rnd.uniform(0.3, 1.8) * cnt, 3)))
                        else:
                            q = Decimal(cnt * rnd.choice([1, 1, 1, 2, 3 if p.category == "Bebidas" else 1]))
                        unit_price = m(p.price * Decimal("0.88")) if discount_item else p.price
                        tot = m(q * unit_price)
                        subtotal += tot
                        list_sub += m(q * p.price)
                        cost_total += m(q * p.cost)
                        item_rows.append({"id": uuid.uuid4(), "sale_id": sale_id, "product_id": p.id, "name": p.name, "quantity": q,
                                          "list_price": p.price, "unit_price": unit_price, "unit_cost": p.cost, "total": tot})
                    total = subtotal
                    r = rnd.random()
                    customer_id = None
                    if r < 0.35:
                        method = PaymentMethod.dinheiro
                    elif r < 0.66:
                        method = PaymentMethod.pix
                    elif r < 0.84:
                        method = PaymentMethod.debito
                    elif r < 0.965:
                        method = PaymentMethod.credito
                    else:
                        method = PaymentMethod.fiado
                        cust = rnd.choice(fiado_customers)
                        customer_id = cust.id
                    cancelled = (op is pedro and rnd.random() < 0.07) or rnd.random() < 0.008
                    if method == PaymentMethod.dinheiro:
                        cash_in += total
                    sales_rows.append({
                        "id": sale_id, "store_id": store.id, "unit_id": unit.id, "user_id": op.id, "customer_id": customer_id,
                        "cash_session_id": sid, "number": seq, "status": SaleStatus.cancelada if cancelled else SaleStatus.concluida,
                        "subtotal": subtotal, "list_subtotal": list_sub, "discount": Decimal("0"), "total": total,
                        "cost_total": cost_total, "change_given": Decimal("0"), "created_at": ts,
                        "cancelled_at": ts + timedelta(minutes=3) if cancelled else None,
                        "cancelled_by": op.id if cancelled else None,
                        "cancel_reason": "Cliente desistiu da compra" if cancelled else None,
                    })
                    pay_rows.append({"id": uuid.uuid4(), "sale_id": sale_id, "method": method, "amount": total})
                    if cancelled and method == PaymentMethod.dinheiro:
                        cashmov_rows.append({"id": uuid.uuid4(), "store_id": store.id, "session_id": sid, "user_id": op.id,
                                             "kind": "estorno", "amount": total, "note": f"Cancelamento venda #{seq}",
                                             "created_at": ts + timedelta(minutes=3)})
                        cash_in -= total
                    if method == PaymentMethod.fiado and not cancelled:
                        credit_rows.append({"customer_id": customer_id, "sale_id": sale_id, "amount": total, "created_at": ts})

                # sangria no fim da tarde
                sangria = Decimal("0")
                if cash_in > 600:
                    sangria = m(int(cash_in * Decimal("0.6") / 50) * 50)
                    cashmov_rows.append({"id": uuid.uuid4(), "store_id": store.id, "session_id": sid, "user_id": op.id,
                                         "kind": "sangria", "amount": sangria, "note": "Sangria para cofre",
                                         "created_at": datetime.combine(day, time(17, 30), tz)})
                expected = m(opening + cash_in - sangria)
                if is_today:
                    sessions_rows.append({"id": sid, "store_id": store.id, "unit_id": unit.id, "opened_by": op.id, "status": "aberto",
                                          "opening_amount": opening, "opened_at": opened_at})
                    continue
                diff = m(rnd.choice([0, 0, 0, 0.5, -0.5, 1, -1]))
                if op is marina and day >= today - timedelta(days=14) and rnd.random() < 0.45:
                    diff = m(-rnd.uniform(18, 45))
                sessions_rows.append({
                    "id": sid, "store_id": store.id, "unit_id": unit.id, "opened_by": op.id, "closed_by": op.id, "status": "fechado",
                    "opening_amount": opening, "expected_amount": expected, "counted_amount": m(expected + diff), "difference": diff,
                    "opened_at": opened_at, "closed_at": datetime.combine(day, time(21, 5), tz),
                })

    db.execute(insert(CashSession), sessions_rows)
    for i in range(0, len(sales_rows), 2000):
        db.execute(insert(Sale), sales_rows[i:i + 2000])
    for i in range(0, len(item_rows), 5000):
        db.execute(insert(SaleItem), item_rows[i:i + 5000])
    for i in range(0, len(pay_rows), 5000):
        db.execute(insert(SalePayment), pay_rows[i:i + 5000])
    if cashmov_rows:
        db.execute(insert(CashMovement), cashmov_rows)
    store.sale_seq = seq

    # ---------------- fiado: a maioria foi paga; alguns clientes acumulam dívida antiga
    kinds = {c.id: k for c, k in customers}
    for cr in credit_rows:
        age = (today - cr["created_at"].astimezone(tz).date()).days
        kind = kinds[cr["customer_id"]]
        keep_open = (kind == "debt_old" and 35 <= age <= 55) or (kind == "debt_big" and age <= 40) or age <= 10
        credit = Credit(store_id=store.id, customer_id=cr["customer_id"], sale_id=cr["sale_id"], amount=cr["amount"],
                        due_date=cr["created_at"].date() + timedelta(days=30), created_at=cr["created_at"])
        if keep_open:
            credit.status = CreditStatus.aberto
        else:
            credit.status, credit.paid_amount = CreditStatus.pago, cr["amount"]
            db.add(CustomerPayment(store_id=store.id, customer_id=cr["customer_id"], method=PaymentMethod.pix,
                                   amount=cr["amount"], created_at=cr["created_at"] + timedelta(days=rnd.randint(3, 25))))
        db.add(credit)
    # o limite do Bar do Tonho foi reduzido depois das compras: fica acima do limite
    for c, k in customers:
        if k == "debt_big":
            c.credit_limit = m(500)

    # ---------------- estoque final por unidade
    for p, daily, flags in products:
        for unit, f in ((u_main, 1.0), (u_2, 0.45), (u_cd, 0)):
            dd = daily * f
            if unit is u_cd:
                q = Decimal(int(daily * 10)) if daily >= 2 and flags not in ("rupture",) else Decimal("0")
            elif flags == "rupture":
                q = Decimal("0")
            elif flags == "risk":
                q = Decimal(int(dd * 1.5))
            elif flags == "stale":
                q = Decimal(rnd.randint(18, 40))
            elif flags == "excess":
                q = Decimal(int(dd * 150) + 20)
            elif flags == "expiring":
                q = Decimal(int(dd * 9) + 6)
            else:
                q = Decimal(int(dd * rnd.uniform(9, 25)) + 2)
            if p.measure == "kg":
                q = Decimal(str(round(float(q) + rnd.random(), 3)))
            db.add(Stock(store_id=store.id, product_id=p.id, unit_id=unit.id, quantity=q))
            if q:
                db.add(StockMovement(store_id=store.id, unit_id=unit.id, product_id=p.id, user_id=admin.id,
                                     kind=MovementKind.ajuste, quantity=q, balance_after=q, unit_cost=p.cost,
                                     note="Saldo inicial (demonstração)",
                                     created_at=datetime.combine(today - timedelta(days=1), time(6), tz)))

    db.commit()
    print(f"Seed concluído: {len(sales_rows)} vendas, {len(item_rows)} itens, {len(products)} produtos.")
    print("Login: admin@demo.com / demo1234  |  PINs: Carla 1111, João 2222, Marina 3333, Pedro 4444, Roberto 9999")


if __name__ == "__main__":
    run()
