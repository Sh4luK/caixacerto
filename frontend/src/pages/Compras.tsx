import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Field, Modal, PageHeader, Spinner, Table, Tabs } from "../components/ui";
import { get, post, put } from "../lib/api";
import { brl, dt, num, parseNum, whatsappLink } from "../lib/format";
import type { Product, Purchase, Supplier } from "../lib/types";

const STATUS_TONE = { rascunho: "slate", enviado: "blue", recebido: "green", cancelado: "red" } as const;

export default function Compras() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"pedidos" | "fornecedores">("pedidos");
  const pos = useQuery({ queryKey: ["purchases"], queryFn: () => get<Purchase[]>("/purchases") });
  const sups = useQuery({ queryKey: ["suppliers"], queryFn: () => get<Supplier[]>("/suppliers") });
  const products = useQuery({ queryKey: ["products", "all"], queryFn: () => get<Product[]>("/products?limit=2000") });
  const [sel, setSel] = useState<Purchase | null>(null);
  const [newPo, setNewPo] = useState<{ supplier_id: string; items: { product_id: string; quantity: string; unit_cost: string }[] } | null>(null);
  const [sup, setSup] = useState<Partial<Supplier> | null>(null);
  const inv = () => { qc.invalidateQueries({ queryKey: ["purchases"] }); qc.invalidateQueries({ queryKey: ["products"] }); };
  const act = useMutation({ mutationFn: ({ id, a }: { id: string; a: string }) => post<Purchase>(`/purchases/${id}/${a}`), onSuccess: (p) => { setSel(p); inv(); } });
  const create = useMutation({
    mutationFn: () => post("/purchases", { supplier_id: newPo!.supplier_id || null, items: newPo!.items.filter((i) => i.product_id).map((i) => ({ product_id: i.product_id, quantity: parseNum(i.quantity).toFixed(3), unit_cost: parseNum(i.unit_cost).toFixed(2) })) }),
    onSuccess: () => { setNewPo(null); inv(); },
  });
  const saveSup = useMutation({
    mutationFn: () => { const b = { name: sup!.name, phone: sup!.phone || null, email: sup!.email || null, category: sup!.category || null, lead_time_days: Number(sup!.lead_time_days ?? 3) }; return sup!.id ? put(`/suppliers/${sup!.id}`, b) : post("/suppliers", b); },
    onSuccess: () => { setSup(null); qc.invalidateQueries({ queryKey: ["suppliers"] }); },
  });

  const orderText = (p: Purchase) => `Olá! Pedido de compra:\n${p.items.map((i) => `- ${num(i.quantity)} x ${i.name}`).join("\n")}\nPor favor, confirme preço e prazo de entrega.`;

  return (
    <>
      <PageHeader title="Fornecedores e compras" actions={tab === "pedidos"
        ? <Button onClick={() => setNewPo({ supplier_id: "", items: [{ product_id: "", quantity: "", unit_cost: "" }] })}><Plus className="h-4 w-4" />Novo pedido</Button>
        : <Button onClick={() => setSup({ lead_time_days: 3 })}><Plus className="h-4 w-4" />Novo fornecedor</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "pedidos", label: "Pedidos de compra" }, { id: "fornecedores", label: "Fornecedores" }]} />
      {tab === "pedidos" ? (
        <Card padded={false}>
          {pos.isLoading ? <Spinner /> : !pos.data?.length ? <Empty>Nenhum pedido. A Assessora gera pedidos sugeridos quando detecta risco de ruptura.</Empty> : (
            <Table>
              <thead className="bg-slate-50"><tr><th className="th">Data</th><th className="th">Fornecedor</th><th className="th">Itens</th><th className="th text-right">Total</th><th className="th">Situação</th><th className="th">Origem</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {pos.data.map((p) => (
                  <tr key={p.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setSel(p)}>
                    <td className="td">{dt(p.created_at)}</td><td className="td">{p.supplier_name ?? "—"}</td><td className="td">{p.items.length}</td>
                    <td className="td text-right tabular-nums">{brl(p.total)}</td><td className="td"><Badge tone={STATUS_TONE[p.status]}>{p.status}</Badge></td>
                    <td className="td">{p.source === "assessora" ? <Badge tone="blue">Assessora</Badge> : "manual"}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      ) : (
        <Card padded={false}>
          <Table>
            <thead className="bg-slate-50"><tr><th className="th">Nome</th><th className="th">Telefone</th><th className="th">Categoria</th><th className="th text-right">Prazo (dias)</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {sups.data?.map((s) => (
                <tr key={s.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setSup(s)}><td className="td font-medium">{s.name}</td><td className="td">{s.phone ?? "—"}</td><td className="td">{s.category ?? "—"}</td><td className="td text-right">{s.lead_time_days}</td></tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      <Modal open={!!sel} onClose={() => { setSel(null); act.reset(); }} title={`Pedido — ${sel?.supplier_name ?? "sem fornecedor"}`} wide
        footer={sel && (sel.status === "rascunho" || sel.status === "enviado") ? <>
          <Button variant="ghost" onClick={() => act.mutate({ id: sel.id, a: "cancel" })}>Cancelar pedido</Button>
          {sel.supplier_phone && <a className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" target="_blank" rel="noopener noreferrer" href={whatsappLink(sel.supplier_phone, orderText(sel))} onClick={() => sel.status === "rascunho" && act.mutate({ id: sel.id, a: "send" })}><MessageCircle className="h-4 w-4" />Enviar no WhatsApp</a>}
          <Button onClick={() => act.mutate({ id: sel.id, a: "receive" })} loading={act.isPending}>Receber mercadoria</Button>
        </> : undefined}>
        {sel && (
          <>
            {sel.note && <p className="mb-2 text-sm text-slate-600">{sel.note}</p>}
            <Table>
              <thead><tr><th className="th">Produto</th><th className="th text-right">Qtd</th><th className="th text-right">Custo un.</th><th className="th text-right">Total</th></tr></thead>
              <tbody>{sel.items.map((i) => <tr key={i.product_id}><td className="td">{i.name}</td><td className="td text-right">{num(i.quantity)}</td><td className="td text-right tabular-nums">{brl(i.unit_cost)}</td><td className="td text-right tabular-nums">{brl(Number(i.quantity) * Number(i.unit_cost))}</td></tr>)}</tbody>
            </Table>
            <div className="mt-2 text-right font-semibold">Total {brl(sel.total)}</div>
            <p className="mt-2 text-xs text-slate-500">Receber lança a entrada no estoque desta unidade e recalcula o custo médio de cada produto.</p>
            <div className="mt-2"><ErrorBox error={act.error} /></div>
          </>
        )}
      </Modal>

      <Modal open={!!newPo} onClose={() => setNewPo(null)} title="Novo pedido de compra" wide footer={<Button onClick={() => create.mutate()} loading={create.isPending}>Criar pedido</Button>}>
        {newPo && (
          <div className="space-y-3">
            <Field label="Fornecedor"><select className="input" value={newPo.supplier_id} onChange={(e) => setNewPo({ ...newPo, supplier_id: e.target.value })}><option value="">—</option>{sups.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            {newPo.items.map((it, i) => (
              <div key={i} className="flex gap-2">
                <select className="input" value={it.product_id} onChange={(e) => {
                  const p = products.data?.find((x) => x.id === e.target.value);
                  const items = [...newPo.items]; items[i] = { ...it, product_id: e.target.value, unit_cost: p ? String(p.cost).replace(".", ",") : "" }; setNewPo({ ...newPo, items });
                }}><option value="">Produto…</option>{products.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                <input className="input w-24" placeholder="Qtd" inputMode="decimal" value={it.quantity} onChange={(e) => { const items = [...newPo.items]; items[i] = { ...it, quantity: e.target.value }; setNewPo({ ...newPo, items }); }} />
                <input className="input w-28" placeholder="Custo" inputMode="decimal" value={it.unit_cost} onChange={(e) => { const items = [...newPo.items]; items[i] = { ...it, unit_cost: e.target.value }; setNewPo({ ...newPo, items }); }} />
                <button onClick={() => setNewPo({ ...newPo, items: newPo.items.filter((_, j) => j !== i) })} aria-label="Remover"><Trash2 className="h-4 w-4 text-slate-400" /></button>
              </div>
            ))}
            <Button variant="secondary" onClick={() => setNewPo({ ...newPo, items: [...newPo.items, { product_id: "", quantity: "", unit_cost: "" }] })}><Plus className="h-4 w-4" />Item</Button>
            <ErrorBox error={create.error} />
          </div>
        )}
      </Modal>

      <Modal open={!!sup} onClose={() => setSup(null)} title={sup?.id ? "Editar fornecedor" : "Novo fornecedor"} footer={<Button onClick={() => saveSup.mutate()} loading={saveSup.isPending}>Salvar</Button>}>
        {sup && (
          <div className="space-y-3">
            <Field label="Nome"><input className="input" value={sup.name ?? ""} onChange={(e) => setSup({ ...sup, name: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Telefone (WhatsApp)"><input className="input" value={sup.phone ?? ""} onChange={(e) => setSup({ ...sup, phone: e.target.value })} /></Field>
              <Field label="E-mail"><input className="input" type="email" value={sup.email ?? ""} onChange={(e) => setSup({ ...sup, email: e.target.value })} /></Field>
              <Field label="Categoria"><input className="input" value={sup.category ?? ""} onChange={(e) => setSup({ ...sup, category: e.target.value })} /></Field>
              <Field label="Prazo de entrega (dias)" hint="Usado pela Assessora para calcular reposição."><input className="input" type="number" min={0} max={90} value={sup.lead_time_days ?? 3} onChange={(e) => setSup({ ...sup, lead_time_days: Number(e.target.value) })} /></Field>
            </div>
            <ErrorBox error={saveSup.error} />
          </div>
        )}
      </Modal>
    </>
  );
}
