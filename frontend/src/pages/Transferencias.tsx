import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Field, Modal, PageHeader, Spinner, Table } from "../components/ui";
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

  return (
    <>
      <PageHeader title="Unidades e transferências" actions={<>
        {isAdmin && <Button variant="secondary" onClick={() => setUnitEdit({ kind: "loja", active: true })}><Plus className="h-4 w-4" />Nova unidade</Button>}
        <Button disabled={active.length < 2} onClick={() => setForm({ from: unit?.id ?? "", to: active.find((u) => u.id !== unit?.id)?.id ?? "", note: "", items: [{ product_id: "", quantity: "" }] })}><Plus className="h-4 w-4" />Nova transferência</Button>
      </>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Unidades">
          <ul className="divide-y divide-slate-100 text-sm">
            {units.map((u) => (
              <li key={u.id} className="flex items-center justify-between py-2">
                <span>{u.name} {u.kind === "cd" && <Badge tone="blue">depósito</Badge>} {!u.active && <Badge>inativa</Badge>}</span>
                {isAdmin && <button className="text-xs text-brand-700 hover:underline" onClick={() => setUnitEdit(u)}>Editar</button>}
              </li>
            ))}
          </ul>
        </Card>
        <div className="lg:col-span-2">
          <Card title="Histórico de transferências" padded={false}>
            {list.isLoading ? <Spinner /> : !list.data?.length ? <Empty>Nenhuma transferência.</Empty> : (
              <Table>
                <thead className="bg-slate-50"><tr><th className="th">Data</th><th className="th">Origem → destino</th><th className="th">Itens</th></tr></thead>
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

      <Modal open={!!form} onClose={() => setForm(null)} title="Nova transferência" wide footer={<Button onClick={() => create.mutate()} loading={create.isPending}>Transferir</Button>}>
        {form && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Origem"><select className="input" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })}>{active.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
              <Field label="Destino"><select className="input" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })}>{active.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
            </div>
            {form.items.map((l, i) => (
              <div key={i} className="flex gap-2">
                <select className="input" value={l.product_id} onChange={(e) => setLine(i, { product_id: e.target.value })}><option value="">Produto…</option>{products.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                <input className="input w-28" inputMode="decimal" placeholder="Qtd" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />
                <button aria-label="Remover" onClick={() => setForm({ ...form, items: form.items.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4 text-slate-400" /></button>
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
