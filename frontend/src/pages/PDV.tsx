import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Minus, Plus, Printer, ScanBarcode, ShoppingCart, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import BoletoPlanPicker from "../components/BoletoPlanPicker";
import { BoletoList } from "../components/Boletos";
import SalePdfButton from "../components/SalePdfButton";
import { ActionBar, Badge, Button, ErrorBox, Field, Modal } from "../components/ui";
import { get, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { brl, num, parseNum, paymentLabel } from "../lib/format";
import { clearDraft, draftKey, loadDraft, refreshLines, saveDraft, type Line } from "../lib/saleDraft";
import type { BoletoPlan, CashSummary, Customer, PaymentMethod, Product, Sale, Store } from "../lib/types";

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
  const { user, unit } = useAuth();
  const key = draftKey(user?.id ?? "", unit?.id ?? "");
  return <SaleScreen key={key} storageKey={key} />;
}

function SaleScreen({ storageKey }: { storageKey: string }) {
  const { store } = useAuth();
  const [draft] = useState(() => loadDraft(storageKey));
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [cart, setCart] = useState<Line[]>(draft?.cart ?? []);
  const [discount, setDiscount] = useState(draft?.discount ?? "");
  const [customerId, setCustomerId] = useState<string>(draft?.customerId ?? "");
  const [payOpen, setPayOpen] = useState(false);
  const [done, setDone] = useState<Sale | null>(null);
  const [ref, setRef] = useState(() => draft?.ref ?? newRef());
  const [cartOpen, setCartOpen] = useState(false);
  const [bumped, setBumped] = useState(false);
  const [notice, setNotice] = useState<string | null>(draft?.cart.length ? "Continuando a venda que estava em rascunho." : null);
  const searchRef = useRef<HTMLInputElement>(null);

  const cash = useQuery({ queryKey: ["cash-current"], queryFn: () => get<{ session: CashSummary | null }>("/cash/current") });
  const products = useQuery({ queryKey: ["products", "pdv"], queryFn: () => get<Product[]>("/products?active=true") });
  const customers = useQuery({ queryKey: ["customers"], queryFn: () => get<Customer[]>("/customers") });

  useEffect(() => saveDraft(storageKey, { cart, discount, customerId, ref }), [storageKey, cart, discount, customerId, ref]);
  // O rascunho pode ser antigo: acerta preço, estoque e cliente com o cadastro atual.
  useEffect(() => {
    if (!products.data) return;
    const next = refreshLines(cart, products.data);
    if (next.cart !== cart) setCart(next.cart);
    if (next.messages.length) setNotice(next.messages.join(" "));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products.data]);
  useEffect(() => {
    if (customerId && customers.data && !customers.data.some((c) => c.id === customerId && c.active)) setCustomerId("");
  }, [customerId, customers.data]);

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

  const reset = () => { setCart([]); setDiscount(""); setCustomerId(""); setRef(newRef()); setNotice(null); };

  if (cash.data && !cash.data.session) {
    return (
      <div className="leafy leafy-dim mx-auto mt-16 max-w-md rounded-4xl p-8 text-center">
        <h2 className="display text-4xl">Caixa fechado</h2>
        <p className="mt-3 text-sm text-white/80">Abra o seu caixa informando o troco inicial antes de vender.</p>
        <Link to="/caixa" className="mt-6 inline-flex min-h-[44px] items-center rounded-full bg-white px-6 py-2.5 text-sm font-medium text-ink hover:bg-brand-50">Abrir caixa</Link>
      </div>
    );
  }

  const itemCount = cart.length;
  const bump = () => { setBumped(true); setTimeout(() => setBumped(false), 220); };
  const startPay = () => { setCartOpen(false); setPayOpen(true); };

  const cartLines = (dark: boolean) => (
    <>
      {cart.length === 0 && <div className={clsx("p-6 text-center text-sm", dark ? "text-white/70" : "text-slate-500")}>Nenhum item.</div>}
      {cart.map((l, idx) => (
        <div key={idx} className={clsx("py-3", dark ? "px-4" : "px-1")}>
          <div className="flex items-start justify-between gap-2">
            <div className="text-sm font-medium">{l.product.name}</div>
            <button onClick={() => setCart(cart.filter((_, i) => i !== idx))} aria-label="Remover" className={clsx("press flex shrink-0 items-center justify-center", dark ? "" : "-mr-2 -mt-2 h-11 w-11")}>
              <Trash2 className={clsx("h-4 w-4", dark ? "text-white/70 hover:text-red-300" : "text-slate-500")} />
            </button>
          </div>
          <div className="mt-1 flex items-center gap-2 text-sm">
            {l.product.measure !== "kg" ? (
              <div className={clsx("flex items-center rounded-full border", dark ? "border-white/30" : "border-ink/15 bg-white")}>
                <button className={clsx("press flex items-center justify-center rounded-full", dark ? "px-3 py-1.5 hover:bg-white/10" : "h-11 w-11")} onClick={() => setCart(cart.map((x, i) => i === idx ? { ...x, quantity: Math.max(1, x.quantity - 1) } : x))} aria-label="Diminuir"><Minus className="h-3.5 w-3.5" /></button>
                <span className="w-8 text-center tabular-nums">{l.quantity}</span>
                <button className={clsx("press flex items-center justify-center rounded-full", dark ? "px-3 py-1.5 hover:bg-white/10" : "h-11 w-11")} onClick={() => l.quantity < Number(l.product.stock) ? setCart(cart.map((x, i) => i === idx ? { ...x, quantity: x.quantity + 1 } : x)) : setNotice(`Estoque de ${l.product.name}: ${num(l.product.stock)}`)} aria-label="Aumentar"><Plus className="h-3.5 w-3.5" /></button>
              </div>
            ) : <span className="tabular-nums">{num(l.quantity)} kg</span>}
            <span className={dark ? "text-white/60" : "text-slate-400"}>×</span>
            <button className={clsx("tabular-nums underline decoration-dotted", !dark && "min-h-[44px] px-1", l.unit_price < Number(l.product.effective_price) && (dark ? "text-amber-300" : "text-amber-700"))}
              title="Alterar preço nesta venda"
              onClick={() => {
                const v = prompt(`Preço unitário de ${l.product.name}:`, String(l.unit_price).replace(".", ","));
                const n = v ? parseNum(v) : NaN;
                if (n >= 0) setCart(cart.map((x, i) => (i === idx ? { ...x, unit_price: round2(n) } : x)));
              }}>{brl(l.unit_price)}</button>
            <span className={clsx("ml-auto font-semibold tabular-nums", dark && "text-white")}>{brl(round2(l.quantity * l.unit_price))}</span>
          </div>
        </div>
      ))}
    </>
  );

  const cartTotals = (dark: boolean) => (
    <>
      {listSubtotal > subtotal && <div className={clsx("flex justify-between text-xs", dark ? "text-amber-300" : "text-amber-700")}><span>Desconto em preços editados</span><span>-{brl(listSubtotal - subtotal)}</span></div>}
      <div className={clsx("flex justify-between text-sm", dark ? "text-white/80" : "text-slate-600")}><span>Subtotal</span><span className="tabular-nums">{brl(subtotal)}</span></div>
      {disc > 0 && <div className={clsx("flex justify-between text-sm", dark ? "text-white/80" : "text-slate-600")}><span>Desconto</span><span className="tabular-nums">-{brl(disc)}</span></div>}
      <div className="flex items-end justify-between pt-2"><span className={clsx("text-sm font-medium", dark ? "text-white/80" : "text-slate-600")}>Total</span><span className="display text-5xl tabular-nums">{brl(total)}</span></div>
    </>
  );

  return (
    <div className="grid gap-5 lg:grid-cols-5">
      <div className="lg:col-span-3">
        <div className="sticky top-[calc(env(safe-area-inset-top,0px)+3.75rem)] z-20 -mx-1 mb-3 bg-canvas/80 px-1 pb-2 pt-1 backdrop-blur-xl lg:static lg:z-auto lg:mx-0 lg:mb-4 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
          <div className="relative">
            <ScanBarcode className="absolute left-5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
            <input ref={searchRef} autoFocus className="input rounded-full py-3.5 pl-12 pr-5 text-base" placeholder="Bipe o código ou digite o nome" enterKeyHint="search"
              value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onEnter()} />
          </div>
        </div>
        {notice && <div className="mb-4 rounded-2xl bg-amber-50 px-4 py-2.5 text-sm text-amber-800" role="status">{notice}</div>}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3">
          {filtered.map((p) => {
            const out = Number(p.stock) <= 0;
            return (
              <button key={p.id} onClick={() => { add(p); bump(); }} disabled={out}
                className={clsx("press group flex min-h-[120px] flex-col rounded-3xl bg-white p-3.5 text-left text-sm transition sm:min-h-[132px] sm:p-4", out ? "opacity-50" : "hover:-translate-y-0.5 hover:ring-2 hover:ring-brand-700")}>
                <div className="line-clamp-2 font-semibold leading-snug">{p.name}</div>
                <div className="mt-1 text-xs text-slate-500">{out ? "sem estoque" : `${num(p.stock)} ${p.measure}`}</div>
                {p.promo_price && Number(p.effective_price) < Number(p.price) && <div className="mt-1.5"><Badge tone="green">promoção</Badge></div>}
                <div className="mt-auto flex items-end justify-between gap-1.5 pt-3">
                  <span className="font-display text-base font-bold tabular-nums tracking-tight sm:text-lg">{brl(p.effective_price)}{p.measure === "kg" && <span className="text-xs font-normal">/kg</span>}</span>
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ink text-white transition group-hover:scale-105 group-active:scale-90 group-disabled:bg-slate-300" aria-hidden="true"><Plus className="h-5 w-5" /></span>
                </div>
              </button>
            );
          })}
        </div>
        {itemCount > 0 && <div className="h-24 lg:hidden" aria-hidden />}
      </div>

      <div className="hidden lg:col-span-2 lg:block">
        <div className="leafy leafy-dim sticky top-16 flex max-h-[calc(100dvh-5rem)] flex-col rounded-4xl">
          <div className="flex shrink-0 items-baseline justify-between gap-2 px-5 pb-2 pt-5">
            <span className="font-display text-lg font-semibold tracking-tight">Carrinho ({cart.length})</span>
            {cart.length > 0 && <span className="text-xs text-white/70">Rascunho salvo</span>}
          </div>
          <div className="min-h-[4rem] divide-y divide-white/10 overflow-y-auto px-1">{cartLines(true)}</div>
          <div className="shrink-0 space-y-2 p-5 pt-3">
            <div className="glass grid grid-cols-2 gap-2 p-3 [&_.input]:rounded-full [&_.label]:text-white/80">
              <Field label="Cliente (opcional)">
                <select className="input" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                  <option value="">—</option>
                  {customers.data?.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <Field label="Desconto (R$)"><input className="input" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0,00" /></Field>
            </div>
            {cartTotals(true)}
            <div className="flex gap-2 pt-2">
              <Button variant="secondary" className="min-h-[48px] border-white/40 text-white hover:border-white hover:bg-white/10" onClick={reset} disabled={!cart.length}>Limpar</Button>
              <Button variant="light" className="min-h-[48px] flex-1 py-3 text-base font-semibold" disabled={!cart.length} onClick={() => setPayOpen(true)}>Cobrar {brl(total)}</Button>
            </div>
          </div>
        </div>
      </div>

      {/* Celular: resumo flutuante do carrinho; toque abre a folha com o carrinho completo. */}
      {itemCount > 0 && (
        <ActionBar className="lg:hidden">
          <button onClick={() => setCartOpen(true)} className="press flex min-h-[48px] min-w-0 flex-1 items-center gap-3 rounded-full pl-2 pr-2 text-left" aria-label={`Ver carrinho, ${itemCount} itens, total ${brl(total)}`}>
            <span className={clsx("relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ink text-white transition-transform duration-200", bumped && "scale-125")}>
              <ShoppingCart className="h-5 w-5" />
              <span className="absolute -right-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-brand-500 px-1 text-[11px] font-bold tabular-nums text-ink">{itemCount}</span>
            </span>
            <span className="min-w-0">
              <span className="block text-[11px] font-medium leading-none text-slate-600">Ver carrinho</span>
              <span className="mt-1 block truncate font-display text-xl font-bold leading-none tabular-nums text-ink">{brl(total)}</span>
            </span>
          </button>
          <button onClick={startPay} className="press lg-ink min-h-[48px] shrink-0 rounded-full px-6 text-base font-semibold">Cobrar</button>
        </ActionBar>
      )}

      <Modal open={cartOpen && itemCount > 0} onClose={() => setCartOpen(false)} title={`Carrinho (${itemCount})`}
        footer={<><Button variant="secondary" size="lg" onClick={() => { reset(); setCartOpen(false); }}>Limpar</Button><Button size="lg" onClick={startPay}>Cobrar {brl(total)}</Button></>}>
        <p className="text-xs text-slate-600">Rascunho salvo: você pode sair e continuar depois.</p>
        <div className="divide-y divide-ink/10">{cartLines(false)}</div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Field label="Cliente (opcional)">
            <select className="input" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              <option value="">—</option>
              {customers.data?.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Desconto (R$)"><input className="input" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0,00" /></Field>
        </div>
        <div className="mt-4 space-y-1.5">{cartTotals(false)}</div>
      </Modal>

      <PaymentModal open={payOpen} onClose={() => setPayOpen(false)} total={total} customer={customers.data?.find((c) => c.id === customerId)}
        customers={customers.data ?? []} onCustomer={setCustomerId}
        onPaid={async (payments, boleto_plan) => {
          const sale = await post<Sale>("/sales", {
            client_ref: ref, customer_id: customerId || null, discount: disc.toFixed(2),
            items: cart.map((l) => ({ product_id: l.product.id, quantity: String(l.quantity), unit_price: l.unit_price.toFixed(2) })),
            payments, boleto_plan,
          });
          clearDraft(storageKey); // mesmo que a pessoa já tenha saído desta tela
          setPayOpen(false);
          setDone(sale);
          reset();
          qc.invalidateQueries({ queryKey: ["products"] });
          qc.invalidateQueries({ queryKey: ["cash-current"] });
          qc.invalidateQueries({ queryKey: ["dashboard"] });
        }} />

      <Modal open={!!done} onClose={() => setDone(null)} title={`Venda #${done?.number} registrada`}
        footer={<>{done && <SalePdfButton sale={done} />}<Button variant="secondary" onClick={() => done && printReceipt(done, store)}><Printer className="h-4 w-4" />Imprimir recibo</Button><Button onClick={() => { setDone(null); searchRef.current?.focus(); }}>Nova venda</Button></>}>
        <div className="text-center">
          <div className="display text-5xl tabular-nums">{brl(done?.total)}</div>
          {done && Number(done.change_given) > 0 && <div className="mt-2 text-lg text-brand-800">Troco: <span className="font-semibold">{brl(done.change_given)}</span></div>}
          <div className="mt-2 text-sm text-slate-500">{done?.payments.map((p) => `${paymentLabel[p.method]} ${brl(p.amount)}`).join(" + ")}</div>
        </div>
        {done && <BoletoList boletos={done.boletos ?? []} onChange={(nb) => setDone({ ...done, boletos: done.boletos.map((x) => (x.id === nb.id ? nb : x)) })} />}
      </Modal>
    </div>
  );
}

function PaymentModal({ open, onClose, total, customer, customers, onCustomer, onPaid }:
  { open: boolean; onClose: () => void; total: number; customer?: Customer; customers: Customer[]; onCustomer: (id: string) => void; onPaid: (p: { method: PaymentMethod; amount: string }[], plan: BoletoPlan | null) => Promise<void> }) {
  const [pays, setPays] = useState<{ method: PaymentMethod; amount: string }[]>([]);
  const [method, setMethod] = useState<PaymentMethod>("dinheiro");
  const [amount, setAmount] = useState("");
  const paid = round2(pays.reduce((s, p) => s + Number(p.amount), 0));
  const remaining = round2(total - paid);
  const [plan, setPlan] = useState<BoletoPlan | null>(null);
  const hasBoleto = pays.some((p) => p.method === "boleto");
  const clear = () => { setPays([]); setPlan(null); setAmount(""); setMethod("dinheiro"); };
  const close = () => { if (finish.isPending) return; clear(); finish.reset(); onClose(); };

  const value = amount ? parseNum(amount) : remaining;
  const boletoValue = value > 0 ? value : 0;
  /** Motivo que impede usar a forma de pagamento com este valor, ou null. */
  const problem = (m: PaymentMethod, v: number): string | null => {
    if (!(v > 0)) return "Informe um valor válido.";
    if ((m === "fiado" || m === "boleto") && !customer) return `Escolha o cliente para vender no ${m}.`;
    if (m === "boleto" && hasBoleto) return "Só é possível um pagamento em boleto por venda.";
    if (m === "boleto" && !plan) return "Escolha os prazos do boleto.";
    if (m !== "dinheiro" && v > remaining + 0.001) return "Só pagamento em dinheiro pode ultrapassar o total (troco).";
    return null;
  };
  const addPay = (m = method, raw = amount) => {
    const v = raw ? parseNum(raw) : remaining;
    const p = problem(m, v);
    if (p) return alert(p);
    setPays([...pays, { method: m, amount: v.toFixed(2) }]);
    setAmount("");
  };

  // Finalizar já inclui a forma selecionada; "Adicionar" só é preciso para dividir o pagamento.
  const pending = remaining > 0.001;
  const blocked = pending
    ? problem(method, value) ?? (value < remaining - 0.001 ? `Faltam ${brl(round2(remaining - value))}. Clique em Adicionar e escolha outra forma para o restante.` : null)
    : pays.length ? null : "Informe o pagamento.";
  const finish = useMutation({
    mutationFn: () => {
      const all = pending ? [...pays, { method, amount: value.toFixed(2) }] : pays;
      return onPaid(all, all.some((p) => p.method === "boleto") ? plan : null);
    },
    onSuccess: clear,
  });

  return (
    <Modal open={open} onClose={close} title="Pagamento"
      footer={
        <div className="!w-full space-y-2">
          <ErrorBox error={finish.error} />
          {blocked && <p id="pay-blocked" className="text-center text-sm text-slate-600" role="status">{blocked}</p>}
          <Button onClick={() => finish.mutate()} disabled={!!blocked} aria-describedby={blocked ? "pay-blocked" : undefined} loading={finish.isPending} size="lg" className="w-full text-base">
            Finalizar venda{pending ? ` · ${paymentLabel[method]}` : ""}
          </Button>
        </div>
      }>
      <div className="mb-4 flex items-end justify-between"><span className="text-sm text-slate-600">Total</span><span className="display text-4xl tabular-nums">{brl(total)}</span></div>
      <div className="mb-3 flex flex-wrap gap-2">
        {(["dinheiro", "pix", "debito", "credito", "fiado", "boleto"] as PaymentMethod[]).map((m) => (
          <button key={m} onClick={() => setMethod(m)} className={clsx("chip press min-h-[48px] flex-1 px-5 text-base", method === m && "chip-active")}>{paymentLabel[m]}</button>
        ))}
      </div>
      {(method === "fiado" || method === "boleto") && (
        <div className="mb-3">
          <Field label="Cliente" hint={method === "fiado" && customer ? `Em aberto ${brl(customer.balance)} de limite ${brl(customer.credit_limit)}` : undefined}>
            <select className="input" value={customer?.id ?? ""} disabled={pays.some((p) => p.method === "fiado" || p.method === "boleto")} onChange={(e) => onCustomer(e.target.value)}>
              <option value="">Escolha o cliente</option>
              {customers.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        </div>
      )}
      {method === "boleto" && (
        <div className="mb-3">
          {hasBoleto && <div className="mb-2 text-xs text-slate-600">Já há um pagamento em boleto nesta venda.</div>}
          <BoletoPlanPicker value={plan} onChange={setPlan} total={boletoValue} />
        </div>
      )}
      <div className="flex gap-2">
        <input className="input min-w-0 rounded-full" inputMode="decimal" enterKeyHint="done" placeholder={remaining > 0 ? `Valor (restante ${brl(remaining)})` : "Valor"} value={amount}
          onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addPay()} autoFocus />
        <Button variant="secondary" className="shrink-0 !w-auto" onClick={() => addPay()} disabled={!pending}>Adicionar</Button>
      </div>
      {method === "dinheiro" && remaining > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {[remaining, 10, 20, 50, 100].filter((v, i, a) => v >= remaining && a.indexOf(v) === i).map((v) => (
            <button key={v} className="press min-h-[48px] rounded-full bg-ink/5 px-5 py-2 text-base font-medium tabular-nums hover:bg-ink/10" onClick={() => addPay("dinheiro", String(v))}>{brl(v)}</button>
          ))}
        </div>
      )}
      <ul className="mt-4 space-y-1 text-sm">
        {pays.map((p, i) => (
          <li key={i} className="flex items-center justify-between rounded-full bg-white py-0.5 pl-4 pr-4">
            <span>{paymentLabel[p.method]}</span>
            <span className="flex items-center gap-2 tabular-nums">{brl(p.amount)}<button className="-mr-3 flex h-11 w-11 items-center justify-center" onClick={() => { if (p.method === "boleto") setPlan(null); setPays(pays.filter((_, j) => j !== i)); }} aria-label="Remover pagamento"><Trash2 className="h-4 w-4 text-slate-500" /></button></span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex justify-between text-sm">
        <span>{remaining >= 0 ? "Falta" : "Troco"}</span>
        <span className={clsx("text-lg font-semibold tabular-nums", remaining < 0 && "text-brand-800")}>{brl(Math.abs(remaining))}</span>
      </div>
    </Modal>
  );
}
