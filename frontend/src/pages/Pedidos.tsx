import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search, Trash2, UserPlus } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import BoletoPlanPicker from "../components/BoletoPlanPicker";
import { BoletoList, BoletosTab } from "../components/Boletos";
import SalePdfButton from "../components/SalePdfButton";
import { ActionBar, Badge, Button, Card, Empty, ErrorBox, Field, List, ListItem, Modal, PageHeader, Spinner, Table, Tabs } from "../components/ui";
import { get, post, put } from "../lib/api";
import { boletoPlans, brl, dt, num, parseNum } from "../lib/format";
import type { BoletoPlan, Customer, Order, Product, Sale } from "../lib/types";

const STATUS_TONE = { aberto: "blue", faturado: "green", cancelado: "red" } as const;
const planLabel = (p: BoletoPlan | null) => boletoPlans.find((x) => x.id === p)?.label;

interface FormItem { product_id: string; name: string; quantity: string; price: string }
interface Form { id?: string; customer_id: string; items: FormItem[]; discount: string; note: string; plan: BoletoPlan | null }
const emptyForm: Form = { customer_id: "", items: [], discount: "", note: "", plan: null };
const comma = (v: string | number) => String(v).replace(".", ",");
const lineTotal = (i: FormItem) => { const q = parseNum(i.quantity), p = parseNum(i.price); return q > 0 && p >= 0 ? q * p : 0; };

export default function Pedidos() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"pedidos" | "boletos">("pedidos");
  const orders = useQuery({ queryKey: ["orders"], queryFn: () => get<Order[]>("/orders") });
  const customers = useQuery({ queryKey: ["customers"], queryFn: () => get<Customer[]>("/customers") });
  const products = useQuery({ queryKey: ["products", "all"], queryFn: () => get<Product[]>("/products?limit=2000") });
  const [sel, setSel] = useState<Order | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [search, setSearch] = useState("");
  const [newCust, setNewCust] = useState<{ name: string; document: string; phone: string; address: string } | null>(null);
  const [gen, setGen] = useState<{ order: Order; plan: BoletoPlan | null } | null>(null);
  const [done, setDone] = useState<Sale | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const saleQ = useQuery({
    queryKey: ["sales", sel?.sale_id], enabled: !!sel?.sale_id && sel.status === "faturado",
    queryFn: () => get<Sale>(`/sales/${sel!.sale_id}`),
  });
  const detailSale = saleQ.data;

  const inv = (...keys: string[]) => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const closeDetail = () => { setSel(null); setConfirmCancel(false); cancel.reset(); };

  const createCust = useMutation({
    mutationFn: () => post<Customer>("/customers", {
      name: newCust!.name.trim(), document: newCust!.document.trim() || null, phone: newCust!.phone.trim() || null, address: newCust!.address.trim() || null,
    }),
    onSuccess: (c) => { inv("customers"); setForm((f) => (f ? { ...f, customer_id: c.id } : f)); setNewCust(null); },
  });

  const save = useMutation({
    mutationFn: (f: Form) => {
      const body = {
        customer_id: f.customer_id,
        items: f.items.map((i) => ({ product_id: i.product_id, quantity: parseNum(i.quantity).toFixed(3), unit_price: parseNum(i.price).toFixed(2) })),
        discount: (f.discount.trim() ? parseNum(f.discount) : 0).toFixed(2), boleto_plan: f.plan, note: f.note.trim() || null,
      };
      return f.id ? put<Order>(`/orders/${f.id}`, body) : post<Order>("/orders", body);
    },
    onSuccess: (o, f) => { setForm(null); setNewCust(null); inv("orders"); if (f.id) setSel(o); },
  });

  const cancel = useMutation({
    mutationFn: (id: string) => post<Order>(`/orders/${id}/cancel`),
    onSuccess: () => { inv("orders"); closeDetail(); },
  });

  const makeSale = useMutation({
    mutationFn: ({ order, plan }: { order: Order; plan: BoletoPlan | null }) => post<Sale>(`/orders/${order.id}/sale`, { boleto_plan: plan }),
    onSuccess: (s) => { setGen(null); setSel(null); setDone(s); inv("orders", "boletos", "sales", "products", "cash-current", "dashboard", "customers"); },
  });

  const subtotal = form ? form.items.reduce((s, i) => s + lineTotal(i), 0) : 0;
  const discount = form && form.discount.trim() ? parseNum(form.discount) : 0;
  const total = Math.max(0, subtotal - (Number.isFinite(discount) ? discount : 0));

  const openNew = () => { setFormError(null); setSearch(""); save.reset(); setForm({ ...emptyForm }); };
  const openEdit = (o: Order) => {
    setFormError(null); setSearch(""); save.reset();
    setForm({ id: o.id, customer_id: o.customer_id, discount: Number(o.discount) ? comma(o.discount) : "", note: o.note ?? "", plan: o.boleto_plan,
      items: o.items.map((i) => ({ product_id: i.product_id, name: i.name, quantity: comma(Number(i.quantity)), price: comma(i.unit_price) })) });
  };

  const submit = () => {
    if (!form) return;
    if (!form.customer_id) return setFormError("Escolha o cliente.");
    if (!form.items.length) return setFormError("Adicione ao menos um item.");
    for (const i of form.items) {
      const q = parseNum(i.quantity), p = parseNum(i.price);
      if (!(q > 0)) return setFormError(`Informe uma quantidade válida para ${i.name}.`);
      if (!Number.isFinite(p) || p < 0) return setFormError(`Informe um preço válido para ${i.name}.`);
    }
    if (form.discount.trim() && (!Number.isFinite(discount) || discount < 0)) return setFormError("Desconto inválido.");
    if (discount > subtotal) return setFormError("O desconto não pode passar do subtotal.");
    setFormError(null);
    save.mutate(form);
  };

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return (products.data ?? []).filter((p) => p.active && (p.name.toLowerCase().includes(q) || p.barcode === search.trim() || p.sku?.toLowerCase() === q)).slice(0, 6);
  }, [search, products.data]);

  const addProduct = (p: Product) => {
    setForm((f) => {
      if (!f) return f;
      const idx = f.items.findIndex((i) => i.product_id === p.id);
      if (idx >= 0) {
        const items = [...f.items];
        items[idx] = { ...items[idx], quantity: comma((parseNum(items[idx].quantity) || 0) + 1) };
        return { ...f, items };
      }
      return { ...f, items: [...f.items, { product_id: p.id, name: p.name, quantity: "1", price: comma(p.effective_price) }] };
    });
    setSearch("");
  };
  const setItem = (i: number, patch: Partial<FormItem>) => setForm((f) => (f ? { ...f, items: f.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) } : f));

  const activeCustomers = customers.data?.filter((c) => c.active || c.id === form?.customer_id) ?? [];
  const newBtn = <Button className="flex-1 lg:flex-none" onClick={openNew}><Plus className="h-4 w-4" />Novo pedido</Button>;
  const itemsLabel = (o: Order) => `${o.items.length} ${o.items.length === 1 ? "item" : "itens"}`;

  return (
    <>
      <PageHeader title="Pedidos e boletos" actions={tab === "pedidos" ? <div className="hidden lg:block">{newBtn}</div> : undefined} />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "pedidos", label: "Pedidos" }, { id: "boletos", label: "Boletos" }]} />
      {tab === "boletos" ? <BoletosTab /> : (
        <>
          <ErrorBox error={orders.error} />
          <div className="sm:hidden">
            {orders.isLoading ? <Spinner /> : !orders.data?.length ? <Empty>Nenhum pedido ainda. Registre o pedido do cliente e gere a venda quando for faturar.</Empty> : (
              <List>
                {orders.data.map((o) => (
                  <ListItem key={o.id} onClick={() => setSel(o)} title={`#${o.number} · ${o.customer_name ?? "—"}`}
                    subtitle={`${dt(o.created_at)} · ${itemsLabel(o)}${o.sale_number ? ` · venda #${o.sale_number}` : ""}`}
                    meta={<Badge tone={STATUS_TONE[o.status]}>{o.status}</Badge>}
                    right={<span className="font-semibold tabular-nums">{brl(o.total)}</span>} />
                ))}
              </List>
            )}
          </div>
          <Card padded={false} className="hidden overflow-hidden sm:block">
            {orders.isLoading ? <Spinner /> : !orders.data?.length ? <Empty>Nenhum pedido ainda. Registre o pedido do cliente e gere a venda quando for faturar.</Empty> : (
              <Table>
                <thead className="bg-canvas/70"><tr><th className="th">Nº</th><th className="th">Data</th><th className="th">Cliente</th><th className="th">Itens</th><th className="th text-right">Total</th><th className="th">Situação</th><th className="th">Venda</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {orders.data.map((o) => (
                    <tr key={o.id} className="cursor-pointer hover:bg-canvas" onClick={() => setSel(o)}>
                      <td className="td font-semibold">#{o.number}</td><td className="td">{dt(o.created_at)}</td><td className="td font-medium">{o.customer_name ?? "—"}</td><td className="td">{o.items.length}</td>
                      <td className="td text-right tabular-nums">{brl(o.total)}</td><td className="td"><Badge tone={STATUS_TONE[o.status]}>{o.status}</Badge></td>
                      <td className="td">{o.sale_number ? `#${o.sale_number}` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
          <ActionBar className="lg:hidden">{newBtn}</ActionBar>
          <div className="h-20 lg:hidden" />
        </>
      )}

      {/* Detalhe */}
      <Modal open={!!sel} onClose={closeDetail} title={sel ? `Pedido #${sel.number}` : "Pedido"} wide
        footer={sel?.status === "aberto" ? (confirmCancel ? <>
          <Button variant="ghost" onClick={() => setConfirmCancel(false)}>Voltar</Button>
          <Button onClick={() => cancel.mutate(sel.id)} loading={cancel.isPending}>Confirmar cancelamento</Button>
        </> : <>
          <Button variant="ghost" onClick={() => setConfirmCancel(true)}>Cancelar pedido</Button>
          <Button variant="secondary" onClick={() => { const o = sel; closeDetail(); openEdit(o); }}>Editar</Button>
          <Button onClick={() => { makeSale.reset(); setGen({ order: sel, plan: sel.boleto_plan }); }}>Gerar venda</Button>
        </>) : undefined}>
        {sel && (
          <>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={STATUS_TONE[sel.status]}>{sel.status}</Badge>
              <span className="font-medium">{sel.customer_name ?? "—"}</span>
              <span className="text-slate-500">{dt(sel.created_at)}</span>
              {sel.sale_number && <span className="text-slate-500">· venda #{sel.sale_number}</span>}
            </div>
            <Table>
              <thead><tr><th className="th">Produto</th><th className="th text-right">Qtd</th><th className="th text-right">Preço un.</th><th className="th text-right">Total</th></tr></thead>
              <tbody>{sel.items.map((i) => <tr key={i.product_id}><td className="td">{i.name}</td><td className="td text-right">{num(i.quantity)}</td><td className="td text-right tabular-nums">{brl(i.unit_price)}</td><td className="td text-right tabular-nums">{brl(i.total)}</td></tr>)}</tbody>
            </Table>
            <div className="mt-2 space-y-0.5 text-right text-sm">
              <div className="text-slate-600">Subtotal {brl(sel.subtotal)}</div>
              {Number(sel.discount) > 0 && <div className="text-slate-600">Desconto − {brl(sel.discount)}</div>}
              <div className="font-semibold">Total {brl(sel.total)}</div>
            </div>
            {sel.boleto_plan && <p className="mt-2 text-sm text-slate-600">Boleto em 3x: {planLabel(sel.boleto_plan)}</p>}
            {sel.note && <p className="mt-2 text-sm text-slate-600">Obs.: {sel.note}</p>}
            {sel.status === "faturado" && (
              <div className="mt-4">
                {saleQ.isLoading ? <Spinner /> : <ErrorBox error={saleQ.error} />}
                {detailSale && (detailSale.boletos.length
                  ? <BoletoList boletos={detailSale.boletos} onChange={(b) => qc.setQueryData<Sale>(["sales", sel.sale_id], (old) => old && { ...old, boletos: old.boletos.map((x) => (x.id === b.id ? b : x)) })} />
                  : <p className="text-sm text-slate-500">Esta venda não tem boletos.</p>)}
                {detailSale && <div className="mt-3"><SalePdfButton sale={detailSale} /></div>}
              </div>
            )}
            <div className="mt-2"><ErrorBox error={cancel.error} /></div>
          </>
        )}
      </Modal>

      {/* Formulário */}
      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? "Editar pedido" : "Novo pedido"} wide
        footer={<Button onClick={submit} loading={save.isPending} disabled={save.isPending}>{form?.id ? "Salvar pedido" : "Criar pedido"}</Button>}>
        {form && (
          <div className="space-y-4">
            <div>
              <Field label="Cliente">
                <select className="input" value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })}>
                  <option value="">Selecione…</option>
                  {activeCustomers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.document ? ` · ${c.document}` : ""}</option>)}
                </select>
              </Field>
              {!newCust && <Button variant="ghost" className="mt-1" onClick={() => { createCust.reset(); setNewCust({ name: "", document: "", phone: "", address: "" }); }}><UserPlus className="h-4 w-4" />Novo cliente</Button>}
              {newCust && (
                <div className="mt-2 space-y-3 rounded-2xl bg-white p-3">
                  <Field label="Nome"><input className="input" value={newCust.name} onChange={(e) => setNewCust({ ...newCust, name: e.target.value })} /></Field>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="CPF/CNPJ"><input className="input" inputMode="numeric" autoComplete="off" value={newCust.document} onChange={(e) => setNewCust({ ...newCust, document: e.target.value })} /></Field>
                    <Field label="Telefone"><input className="input" type="tel" inputMode="tel" autoComplete="off" value={newCust.phone} onChange={(e) => setNewCust({ ...newCust, phone: e.target.value })} /></Field>
                  </div>
                  <Field label="Endereço"><input className="input" value={newCust.address} onChange={(e) => setNewCust({ ...newCust, address: e.target.value })} /></Field>
                  <ErrorBox error={createCust.error} />
                  <div className="flex gap-2">
                    <Button variant="ghost" onClick={() => setNewCust(null)}>Cancelar</Button>
                    <Button onClick={() => createCust.mutate()} loading={createCust.isPending} disabled={createCust.isPending || newCust.name.trim().length < 2}>Salvar cliente</Button>
                  </div>
                </div>
              )}
            </div>

            <div>
              <Field label="Adicionar produto">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input className="input pl-9" placeholder="Nome ou código de barras" value={search} onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (matches.length) addProduct(matches[0]); } }} />
                </div>
              </Field>
              {products.isLoading && <Spinner />}
              {search.trim() && !matches.length && !products.isLoading && <p className="mt-1 text-xs text-slate-500">Nenhum produto encontrado.</p>}
              {matches.length > 0 && (
                <ul className="mt-1 divide-y divide-ink/10 rounded-2xl bg-white">
                  {matches.map((p) => (
                    <li key={p.id}>
                      <button type="button" className="flex min-h-[44px] w-full items-center justify-between gap-2 px-4 py-2 text-left text-sm hover:bg-canvas" onClick={() => addProduct(p)}>
                        <span className="min-w-0 truncate">{p.name}</span><span className="shrink-0 tabular-nums text-slate-600">{brl(p.effective_price)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {form.items.length > 0 && (
              <div className="space-y-2">
                {form.items.map((it, i) => (
                  <div key={it.product_id} className="rounded-2xl bg-white p-2">
                    <div className="flex items-center justify-between gap-2 px-1">
                      <span className="min-w-0 truncate text-sm font-medium">{it.name}</span>
                      <button type="button" className="flex min-h-[44px] min-w-[44px] items-center justify-center" aria-label={`Remover ${it.name}`} onClick={() => setForm({ ...form, items: form.items.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4 text-slate-400" /></button>
                    </div>
                    <div className="flex items-center gap-2">
                      <input className="input min-w-0 flex-1" placeholder="Qtd" aria-label="Quantidade" inputMode="decimal" value={it.quantity} onChange={(e) => setItem(i, { quantity: e.target.value })} />
                      <input className="input min-w-0 flex-1" placeholder="Preço" aria-label="Preço de venda" inputMode="decimal" value={it.price} onChange={(e) => setItem(i, { price: e.target.value })} />
                      <span className="w-24 shrink-0 text-right text-sm font-semibold tabular-nums">{brl(lineTotal(it))}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Desconto (R$)"><input className="input" inputMode="decimal" value={form.discount} onChange={(e) => setForm({ ...form, discount: e.target.value })} /></Field>
              <Field label="Observação"><input className="input" maxLength={255} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
            </div>

            <div className="text-right text-sm">
              <div className="text-slate-600">Subtotal {brl(subtotal)}</div>
              <div className="text-base font-semibold">Total {brl(total)}</div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between text-xs font-medium text-slate-600">
                <span>Prazo do boleto (opcional)</span>
                {form.plan && <button type="button" className="min-h-[44px] px-2 text-slate-500 underline" onClick={() => setForm({ ...form, plan: null })}>Limpar</button>}
              </div>
              <BoletoPlanPicker value={form.plan} onChange={(plan) => setForm({ ...form, plan })} total={total} />
            </div>

            <ErrorBox error={formError ? new Error(formError) : save.error} />
          </div>
        )}
      </Modal>

      {/* Gerar venda */}
      <Modal open={!!gen} onClose={() => !makeSale.isPending && setGen(null)} title={gen ? `Gerar venda do pedido #${gen.order.number}` : "Gerar venda"}
        footer={gen && <Button onClick={() => makeSale.mutate(gen)} loading={makeSale.isPending} disabled={makeSale.isPending || !gen.plan}>Gerar venda</Button>}>
        {gen && (
          <div className="space-y-3">
            <div className="flex justify-between text-sm"><span>{gen.order.customer_name}</span><span className="text-base font-semibold">{brl(gen.order.total)}</span></div>
            <BoletoPlanPicker value={gen.plan} onChange={(plan) => setGen({ ...gen, plan })} total={Number(gen.order.total)} />
            <p className="text-xs text-slate-500">Gerar a venda baixa o estoque e exige caixa aberto. O total vai inteiro em boleto.</p>
            <ErrorBox error={makeSale.error} />
            {makeSale.error && /caixa/i.test((makeSale.error as Error).message) && <Link to="/caixa" className="inline-flex min-h-[44px] items-center text-sm font-medium text-ink underline">Ir para o caixa</Link>}
          </div>
        )}
      </Modal>

      {/* Venda gerada */}
      <Modal open={!!done} onClose={() => setDone(null)} title={done ? `Venda #${done.number} gerada` : "Venda gerada"} wide
        footer={done && <SalePdfButton sale={done} />}>
        {done && (
          <>
            <p className="mb-3 text-sm text-slate-600">{done.customer_name} · {brl(done.total)}. Anexe o boleto emitido no banco em cada parcela.</p>
            <BoletoList boletos={done.boletos} onChange={(b) => { setDone({ ...done, boletos: done.boletos.map((x) => (x.id === b.id ? b : x)) }); }} />
          </>
        )}
      </Modal>
    </>
  );
}
