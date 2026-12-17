import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Minus, Plus, Printer, ScanBarcode, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, ErrorBox, Field, Modal } from "../components/ui";
import { get, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { brl, num, parseNum, paymentLabel } from "../lib/format";
import type { CashSummary, Customer, PaymentMethod, Product, Sale, Store } from "../lib/types";

interface Line { product: Product; quantity: number; unit_price: number }

const round2 = (v: number) => Math.round(v * 100) / 100;
const newRef = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

const esc = (v: string | null | undefined) =>
  (v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function printReceipt(sale: Sale, store: Store | null) {
  const w = window.open("", "_blank", "width=380,height=640");
  if (!w) return;
  const rows = sale.items.map((i) => `<tr><td colspan="3">${esc(i.name)}</td></tr><tr><td>${num(i.quantity)} x ${brl(i.unit_price)}</td><td></td><td style="text-align:right">${brl(i.total)}</td></tr>`).join("");
  const pays = sale.payments.map((p) => `<tr><td>${paymentLabel[p.method]}</td><td></td><td style="text-align:right">${brl(p.amount)}</td></tr>`).join("");
  w.document.write(`<html><head><title>Venda #${sale.number}</title><style>
    body{font-family:monospace;font-size:12px;width:72mm;margin:0 auto;padding:4mm}
    h1{font-size:14px;text-align:center;margin:0 0 4px} .c{text-align:center} table{width:100%;border-collapse:collapse}
    hr{border:0;border-top:1px dashed #000;margin:6px 0} .t{font-size:14px;font-weight:bold}
  </style></head><body>
    <h1>${esc(store?.name)}</h1><div class="c">${esc(store?.address)}<br>${esc(store?.document)}</div><hr>
    <div>Venda #${sale.number} — ${new Date(sale.created_at).toLocaleString("pt-BR")}</div>
    <div>Operador: ${esc(sale.user_name)}${sale.customer_name ? `<br>Cliente: ${esc(sale.customer_name)}` : ""}</div><hr>
    <table>${rows}</table><hr>
    <table><tr><td>Subtotal</td><td></td><td style="text-align:right">${brl(sale.subtotal)}</td></tr>
    ${Number(sale.discount) > 0 ? `<tr><td>Desconto</td><td></td><td style="text-align:right">-${brl(sale.discount)}</td></tr>` : ""}
    <tr class="t"><td>TOTAL</td><td></td><td style="text-align:right">${brl(sale.total)}</td></tr>${pays}
    ${Number(sale.change_given) > 0 ? `<tr><td>Troco</td><td></td><td style="text-align:right">${brl(sale.change_given)}</td></tr>` : ""}</table><hr>
    <div class="c">${sale.status === "cancelada" ? "*** VENDA CANCELADA ***<br>" : ""}Documento sem valor fiscal<br>Obrigado pela preferência!</div>
    <script>window.onload=()=>{window.print();setTimeout(()=>window.close(),300)}</script></body></html>`);
  w.document.close();
}

export default function PDV() {
  const { store } = useAuth();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [cart, setCart] = useState<Line[]>([]);
  const [discount, setDiscount] = useState("");
  const [customerId, setCustomerId] = useState<string>("");
  const [payOpen, setPayOpen] = useState(false);
  const [done, setDone] = useState<Sale | null>(null);
  const [ref, setRef] = useState(newRef);
  const [notice, setNotice] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const cash = useQuery({ queryKey: ["cash-current"], queryFn: () => get<{ session: CashSummary | null }>("/cash/current") });
  const products = useQuery({ queryKey: ["products", "pdv"], queryFn: () => get<Product[]>("/products?active=true") });
  const customers = useQuery({ queryKey: ["customers"], queryFn: () => get<Customer[]>("/customers") });

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = products.data ?? [];
    if (!s) return list.slice(0, 48);
    return list.filter((p) => p.name.toLowerCase().includes(s) || p.brand?.toLowerCase().includes(s) || p.barcode === s).slice(0, 48);
  }, [q, products.data]);

  const add = (p: Product) => {
    setNotice(null);
    const inCart = cart.find((l) => l.product.id === p.id);
    const step = p.measure === "kg" ? 0 : 1;
    if (Number(p.stock) <= (inCart?.quantity ?? 0) && step) {
      setNotice(`Sem estoque suficiente de ${p.name} (disponível ${num(p.stock)}).`);
      return;
    }
    if (p.measure === "kg") {
      const v = prompt(`Peso de ${p.name} (kg):`, "1");
      const w = v ? parseNum(v) : NaN;
      if (!(w > 0)) return;
      setCart((c) => [...c, { product: p, quantity: w, unit_price: Number(p.effective_price) }]);
    } else if (inCart) {
      setCart((c) => c.map((l) => (l.product.id === p.id ? { ...l, quantity: l.quantity + 1 } : l)));
    } else {
      setCart((c) => [...c, { product: p, quantity: 1, unit_price: Number(p.effective_price) }]);
    }
    setQ("");
    searchRef.current?.focus();
  };

  const onEnter = () => {
    const s = q.trim();
    if (!s) return;
    const exact = products.data?.find((p) => p.barcode === s);
    if (exact) return add(exact);
    if (filtered.length === 1) return add(filtered[0]);
    setNotice("Código não encontrado. Selecione o produto na lista.");
  };

  const subtotal = round2(cart.reduce((s, l) => s + round2(l.quantity * l.unit_price), 0));
  const listSubtotal = round2(cart.reduce((s, l) => s + round2(l.quantity * Number(l.product.effective_price)), 0));
  const disc = Math.min(parseNum(discount) || 0, subtotal);
  const total = round2(subtotal - disc);

  const reset = () => { setCart([]); setDiscount(""); setCustomerId(""); setRef(newRef()); };

  if (cash.data && !cash.data.session) {
    return (
      <div className="mx-auto mt-16 max-w-md rounded-xl border border-amber-200 bg-amber-50 p-6 text-center">
        <h2 className="font-semibold">Caixa fechado</h2>
        <p className="mt-1 text-sm text-slate-600">Abra o seu caixa informando o troco inicial antes de vender.</p>
        <Link to="/caixa" className="mt-4 inline-block rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white">Abrir caixa</Link>
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      <div className="lg:col-span-3">
        <div className="relative mb-3">
          <ScanBarcode className="absolute left-3 top-2.5 h-5 w-5 text-slate-400" />
          <input ref={searchRef} autoFocus className="input py-2.5 pl-10 text-base" placeholder="Bipe o código de barras ou digite o nome"
            value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onEnter()} />
        </div>
        {notice && <div className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{notice}</div>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {filtered.map((p) => {
            const out = Number(p.stock) <= 0;
            return (
              <button key={p.id} onClick={() => add(p)} disabled={out}
                className={clsx("rounded-lg border bg-white p-3 text-left text-sm transition", out ? "border-slate-100 opacity-50" : "border-slate-200 hover:border-brand-600 hover:shadow-sm")}>
                <div className="line-clamp-2 font-medium leading-snug">{p.name}</div>
                <div className="mt-1 flex items-baseline justify-between gap-1">
                  <span className="font-semibold tabular-nums text-brand-800">{brl(p.effective_price)}{p.measure === "kg" && <span className="text-xs font-normal">/kg</span>}</span>
                  <span className="text-xs text-slate-500">{out ? "sem estoque" : `${num(p.stock)} ${p.measure}`}</span>
                </div>
                {p.promo_price && Number(p.effective_price) < Number(p.price) && <Badge tone="green">promoção</Badge>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="lg:col-span-2">
        <div className="sticky top-16 rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-4 py-3 text-sm font-semibold">Carrinho ({cart.length})</div>
          <div className="max-h-[45vh] divide-y divide-slate-100 overflow-y-auto">
            {cart.length === 0 && <div className="p-6 text-center text-sm text-slate-500">Nenhum item.</div>}
            {cart.map((l, idx) => (
              <div key={idx} className="px-4 py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="text-sm font-medium">{l.product.name}</div>
                  <button onClick={() => setCart(cart.filter((_, i) => i !== idx))} aria-label="Remover"><Trash2 className="h-4 w-4 text-slate-400 hover:text-red-600" /></button>
                </div>
                <div className="mt-1 flex items-center gap-2 text-sm">
                  {l.product.measure !== "kg" ? (
                    <div className="flex items-center rounded-lg border border-slate-200">
                      <button className="px-2 py-1" onClick={() => setCart(cart.map((x, i) => i === idx ? { ...x, quantity: Math.max(1, x.quantity - 1) } : x))} aria-label="Diminuir"><Minus className="h-3.5 w-3.5" /></button>
                      <span className="w-8 text-center tabular-nums">{l.quantity}</span>
                      <button className="px-2 py-1" onClick={() => l.quantity < Number(l.product.stock) ? setCart(cart.map((x, i) => i === idx ? { ...x, quantity: x.quantity + 1 } : x)) : setNotice(`Estoque de ${l.product.name}: ${num(l.product.stock)}`)} aria-label="Aumentar"><Plus className="h-3.5 w-3.5" /></button>
                    </div>
                  ) : <span className="tabular-nums">{num(l.quantity)} kg</span>}
                  <span className="text-slate-400">×</span>
                  <button className={clsx("tabular-nums underline decoration-dotted", l.unit_price < Number(l.product.effective_price) && "text-amber-700")}
                    title="Alterar preço nesta venda"
                    onClick={() => {
                      const v = prompt(`Preço unitário de ${l.product.name}:`, String(l.unit_price).replace(".", ","));
                      const n = v ? parseNum(v) : NaN;
                      if (n >= 0) setCart(cart.map((x, i) => (i === idx ? { ...x, unit_price: round2(n) } : x)));
                    }}>{brl(l.unit_price)}</button>
                  <span className="ml-auto font-semibold tabular-nums">{brl(round2(l.quantity * l.unit_price))}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="space-y-2 border-t border-slate-100 p-4">
            <div className="grid grid-cols-2 gap-2">
              <Field label="Cliente (opcional)">
                <select className="input" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                  <option value="">—</option>
                  {customers.data?.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <Field label="Desconto (R$)"><input className="input" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0,00" /></Field>
            </div>
            {listSubtotal > subtotal && <div className="flex justify-between text-xs text-amber-700"><span>Desconto em preços editados</span><span>-{brl(listSubtotal - subtotal)}</span></div>}
            <div className="flex justify-between text-sm text-slate-600"><span>Subtotal</span><span className="tabular-nums">{brl(subtotal)}</span></div>
            {disc > 0 && <div className="flex justify-between text-sm text-slate-600"><span>Desconto</span><span className="tabular-nums">-{brl(disc)}</span></div>}
            <div className="flex justify-between text-xl font-semibold"><span>Total</span><span className="tabular-nums">{brl(total)}</span></div>
            <div className="flex gap-2 pt-1">
              <Button variant="secondary" onClick={reset} disabled={!cart.length}>Limpar</Button>
              <Button className="flex-1 py-3 text-base" disabled={!cart.length} onClick={() => setPayOpen(true)}>Cobrar {brl(total)}</Button>
            </div>
          </div>
        </div>
      </div>

      <PaymentModal open={payOpen} onClose={() => setPayOpen(false)} total={total} customer={customers.data?.find((c) => c.id === customerId)}
        onPaid={async (payments) => {
          const sale = await post<Sale>("/sales", {
            client_ref: ref, customer_id: customerId || null, discount: disc.toFixed(2),
            items: cart.map((l) => ({ product_id: l.product.id, quantity: String(l.quantity), unit_price: l.unit_price.toFixed(2) })),
            payments,
          });
          setPayOpen(false);
          setDone(sale);
          reset();
          qc.invalidateQueries({ queryKey: ["products"] });
          qc.invalidateQueries({ queryKey: ["cash-current"] });
          qc.invalidateQueries({ queryKey: ["dashboard"] });
        }} />

      <Modal open={!!done} onClose={() => setDone(null)} title={`Venda #${done?.number} registrada`}
        footer={<><Button variant="secondary" onClick={() => done && printReceipt(done, store)}><Printer className="h-4 w-4" />Imprimir recibo</Button><Button onClick={() => { setDone(null); searchRef.current?.focus(); }}>Nova venda</Button></>}>
        <div className="text-center">
          <div className="text-3xl font-semibold tabular-nums">{brl(done?.total)}</div>
          {done && Number(done.change_given) > 0 && <div className="mt-2 text-lg text-brand-800">Troco: <span className="font-semibold">{brl(done.change_given)}</span></div>}
          <div className="mt-2 text-sm text-slate-500">{done?.payments.map((p) => `${paymentLabel[p.method]} ${brl(p.amount)}`).join(" + ")}</div>
        </div>
      </Modal>
    </div>
  );
}

function PaymentModal({ open, onClose, total, customer, onPaid }:
  { open: boolean; onClose: () => void; total: number; customer?: Customer; onPaid: (p: { method: PaymentMethod; amount: string }[]) => Promise<void> }) {
  const [pays, setPays] = useState<{ method: PaymentMethod; amount: string }[]>([]);
  const [method, setMethod] = useState<PaymentMethod>("dinheiro");
  const [amount, setAmount] = useState("");
  const paid = round2(pays.reduce((s, p) => s + Number(p.amount), 0));
  const remaining = round2(total - paid);
  const finish = useMutation({ mutationFn: () => onPaid(pays), onSuccess: () => setPays([]) });

  const addPay = (m = method, raw = amount) => {
    const v = raw ? parseNum(raw) : remaining;
    if (!(v > 0)) return;
    if (m === "fiado" && !customer) return alert("Selecione o cliente no carrinho para vender fiado.");
    if (m !== "dinheiro" && v > remaining + 0.001) return alert("Só pagamento em dinheiro pode ultrapassar o total (troco).");
    setPays([...pays, { method: m, amount: v.toFixed(2) }]);
    setAmount("");
  };

  return (
    <Modal open={open} onClose={() => { setPays([]); onClose(); }} title="Pagamento"
      footer={<Button onClick={() => finish.mutate()} disabled={remaining > 0.001 || !pays.length} loading={finish.isPending} className="w-full py-3">Finalizar venda</Button>}>
      <div className="mb-3 flex justify-between text-lg"><span>Total</span><span className="font-semibold tabular-nums">{brl(total)}</span></div>
      <div className="mb-3 grid grid-cols-5 gap-1">
        {(["dinheiro", "pix", "debito", "credito", "fiado"] as PaymentMethod[]).map((m) => (
          <button key={m} onClick={() => setMethod(m)} className={clsx("rounded-lg border px-1 py-2 text-xs font-medium", method === m ? "border-brand-600 bg-brand-50 text-brand-800" : "border-slate-200")}>{paymentLabel[m]}</button>
        ))}
      </div>
      {method === "fiado" && (
        <div className="mb-2 text-xs text-slate-600">{customer ? `Cliente: ${customer.name} — em aberto ${brl(customer.balance)} de limite ${brl(customer.credit_limit)}` : "Selecione um cliente no carrinho."}</div>
      )}
      <div className="flex gap-2">
        <input className="input" inputMode="decimal" placeholder={remaining > 0 ? `Valor (restante ${brl(remaining)})` : "Valor"} value={amount}
          onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addPay()} autoFocus />
        <Button variant="secondary" onClick={() => addPay()}>Adicionar</Button>
      </div>
      {method === "dinheiro" && remaining > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {[remaining, 10, 20, 50, 100].filter((v, i, a) => v >= remaining && a.indexOf(v) === i).map((v) => (
            <button key={v} className="rounded-md bg-slate-100 px-2 py-1 text-xs hover:bg-slate-200" onClick={() => addPay("dinheiro", String(v))}>{brl(v)}</button>
          ))}
        </div>
      )}
      <ul className="mt-4 space-y-1 text-sm">
        {pays.map((p, i) => (
          <li key={i} className="flex justify-between rounded bg-slate-50 px-3 py-1.5">
            <span>{paymentLabel[p.method]}</span>
            <span className="flex items-center gap-2 tabular-nums">{brl(p.amount)}<button onClick={() => setPays(pays.filter((_, j) => j !== i))} aria-label="Remover pagamento"><Trash2 className="h-3.5 w-3.5 text-slate-400" /></button></span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex justify-between text-sm">
        <span>{remaining >= 0 ? "Falta" : "Troco"}</span>
        <span className={clsx("text-lg font-semibold tabular-nums", remaining < 0 && "text-brand-800")}>{brl(Math.abs(remaining))}</span>
      </div>
      <div className="mt-2"><ErrorBox error={finish.error} /></div>
    </Modal>
  );
}
