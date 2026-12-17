import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ActionBar, Button, Card, Empty, ErrorBox, Field, List, ListItem, Modal, PageHeader, RoundButton, Spinner, Table } from "../components/ui";
import { get, post, put } from "../lib/api";
import { useAuth } from "../lib/auth";
import { dt, num, parseNum } from "../lib/format";
import type { Product, Unit } from "../lib/types";

type Line = { product_id: string; quantity: string };

export default function Transferencias() {
  const qc = useQueryClient();
  const { units, unit, user, reload } = useAuth();
  const isAdmin = user?.role === "admin";
  const list = useQuery({ queryKey: ["transfers"], queryFn: () => get<any[]>("/transfers") });
  const products = useQuery({ queryKey: ["products", "all"], queryFn: () => get<Product[]>("/products?limit=2000") });
  const [form, setForm] = useState<{ from: string; to: string; note: string; items: Line[] } | null>(null);
  const [unitEdit, setUnitEdit] = useState<Partial<Unit> | null>(null);
  const active = units.filter((u) => u.active);

  const create = useMutation({
    mutationFn: () => post("/transfers", {
      from_unit_id: form!.from, to_unit_id: form!.to, note: form!.note || null,
      items: form!.items.filter((i) => i.product_id && i.quantity).map((i) => ({ product_id: i.product_id, quantity: parseNum(i.quantity).toFixed(3) })),
    }),
    onSuccess: () => { setForm(null); qc.invalidateQueries({ queryKey: ["transfers"] }); qc.invalidateQueries({ queryKey: ["products"] }); },
  });
  const saveUnit = useMutation({
    mutationFn: () => { const b = { name: unitEdit!.name, kind: unitEdit!.kind ?? "loja", active: unitEdit!.active ?? true }; return unitEdit!.id ? put(`/units/${unitEdit!.id}`, b) : post("/units", b); },
    onSuccess: async () => { setUnitEdit(null); await reload(); },
  });
  const setLine = (i: number, patch: Partial<Line>) => setForm((f) => f && { ...f, items: f.items.map((l, j) => (j === i ? { ...l, ...patch } : l)) });

  const newUnitBtn = isAdmin && <Button variant="secondary" className="lg:flex-none" onClick={() => setUnitEdit({ kind: "loja", active: true })}><Plus className="h-4 w-4" />Nova unidade</Button>;
  const newTransferBtn = <Button className="flex-1 lg:flex-none" disabled={active.length < 2} onClick={() => setForm({ from: unit?.id ?? "", to: active.find((u) => u.id !== unit?.id)?.id ?? "", note: "", items: [{ product_id: "", quantity: "" }] })}><Plus className="h-4 w-4" />Nova transferência</Button>;

  return (
    <>
      <PageHeader title="Unidades e transferências" actions={<div className="hidden items-center gap-2 lg:flex">{newUnitBtn}{newTransferBtn}</div>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div>
          <h2 className="mb-3 font-display text-lg font-semibold tracking-tight">Unidades</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
            {units.map((u) => (
              <li key={u.id} className="leafy leafy-dim flex min-h-[7.5rem] flex-col justify-between rounded-3xl p-5">
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {u.kind === "cd" && <span className="glass rounded-full px-2.5 py-0.5">depósito</span>}
                  {!u.active && <span className="glass rounded-full px-2.5 py-0.5">inativa</span>}
                </div>
                <div className="flex items-end justify-between gap-3">
                  <span className="font-display text-2xl font-bold leading-tight tracking-tight text-white">{u.name}</span>
                  {isAdmin && <RoundButton tone="light" label="Editar" icon={<Pencil className="h-4 w-4" />} onClick={() => setUnitEdit(u)} />}
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className="lg:col-span-2">
          <h2 className="mb-3 font-display text-lg font-semibold tracking-tight sm:hidden">Histórico de transferências</h2>
          <div className="sm:hidden">
            {list.isLoading ? <Spinner /> : !list.data?.length ? <Empty>Nenhuma transferência.</Empty> : (
              <List>
                {list.data.map((t) => (
                  <ListItem key={t.id} title={`${t.from} → ${t.to}`} subtitle={`${dt(t.created_at)}${t.note ? ` · ${t.note}` : ""}`}
                    meta={<span className="text-xs text-slate-600">{t.items.map((i: any) => `${num(i.quantity)} ${i.product}`).join(", ")}</span>} />
                ))}
              </List>
            )}
          </div>
          <Card title="Histórico de transferências" padded={false} className="hidden overflow-hidden sm:block">
            {list.isLoading ? <Spinner /> : !list.data?.length ? <Empty>Nenhuma transferência.</Empty> : (
              <Table>
                <thead className="bg-canvas/70"><tr><th className="th">Data</th><th className="th">Origem → destino</th><th className="th">Itens</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {list.data.map((t) => (
                    <tr key={t.id}><td className="td whitespace-nowrap">{dt(t.created_at)}</td><td className="td">{t.from} → {t.to}{t.note && <div className="text-xs text-slate-500">{t.note}</div>}</td>
                      <td className="td text-xs">{t.items.map((i: any) => `${num(i.quantity)} ${i.product}`).join(", ")}</td></tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      </div>

      <ActionBar className="lg:hidden">{newUnitBtn}{newTransferBtn}</ActionBar>
      <div className="h-20 lg:hidden" />

      <Modal open={!!form} onClose={() => setForm(null)} title="Nova transferência" wide footer={<Button onClick={() => create.mutate()} loading={create.isPending}>Transferir</Button>}>
        {form && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Origem"><select className="input" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })}>{active.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
              <Field label="Destino"><select className="input" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })}>{active.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
            </div>
            {form.items.map((l, i) => (
              <div key={i} className="flex flex-wrap gap-2 rounded-2xl bg-white p-2 sm:flex-nowrap sm:bg-transparent sm:p-0">
                <select className="input w-full sm:w-auto sm:flex-1" value={l.product_id} onChange={(e) => setLine(i, { product_id: e.target.value })}><option value="">Produto…</option>{products.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                <input className="input min-w-0 flex-1 sm:w-28 sm:flex-none" inputMode="decimal" placeholder="Qtd" aria-label="Quantidade" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />
                <button className="flex min-h-[44px] min-w-[44px] items-center justify-center" aria-label="Remover" onClick={() => setForm({ ...form, items: form.items.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4 text-slate-400" /></button>
              </div>
            ))}
            <Button variant="secondary" onClick={() => setForm({ ...form, items: [...form.items, { product_id: "", quantity: "" }] })}><Plus className="h-4 w-4" />Item</Button>
            <Field label="Observação"><input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
            <p className="text-xs text-slate-500">A saída e a entrada são lançadas na mesma operação; se faltar saldo na origem, nada é movimentado.</p>
            <ErrorBox error={create.error} />
          </div>
        )}
      </Modal>

      <Modal open={!!unitEdit} onClose={() => setUnitEdit(null)} title={unitEdit?.id ? "Editar unidade" : "Nova unidade"} footer={<Button onClick={() => saveUnit.mutate()} loading={saveUnit.isPending}>Salvar</Button>}>
        {unitEdit && (
          <div className="space-y-3">
            <Field label="Nome"><input className="input" value={unitEdit.name ?? ""} onChange={(e) => setUnitEdit({ ...unitEdit, name: e.target.value })} /></Field>
            <Field label="Tipo"><select className="input" value={unitEdit.kind ?? "loja"} onChange={(e) => setUnitEdit({ ...unitEdit, kind: e.target.value as Unit["kind"] })}><option value="loja">Loja (vende)</option><option value="cd">Depósito / CD</option></select></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={unitEdit.active ?? true} onChange={(e) => setUnitEdit({ ...unitEdit, active: e.target.checked })} /> Ativa</label>
            <ErrorBox error={saveUnit.error} />
          </div>
        )}
      </Modal>
    </>
  );
}
