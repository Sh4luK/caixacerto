import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Plus } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Field, Modal, PageHeader, Spinner, Table, Tabs } from "../components/ui";
import { get, post, put } from "../lib/api";
import { useAuth } from "../lib/auth";
import { brl, d, dt, parseNum, paymentLabel, whatsappLink } from "../lib/format";
import type { Customer, PaymentMethod } from "../lib/types";

const EMPTY = { name: "", phone: "", document: "", address: "", credit_limit: "0", active: true };

export default function Clientes() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"todos" | "fiado">("fiado");
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<(typeof EMPTY & { id?: string }) | null>(null);
  const [view, setView] = useState<Customer | null>(null);
  const list = useQuery({ queryKey: ["customers", tab, q], queryFn: () => get<Customer[]>(`/customers?with_debt=${tab === "fiado"}${q ? `&q=${encodeURIComponent(q)}` : ""}`) });
  const save = useMutation({
    mutationFn: (c: typeof EMPTY & { id?: string }) => {
      const body = { ...c, credit_limit: (parseNum(String(c.credit_limit)) || 0).toFixed(2), phone: c.phone || null, document: c.document || null, address: c.address || null };
      return c.id ? put(`/customers/${c.id}`, body) : post("/customers", body);
    },
    onSuccess: () => { setEdit(null); qc.invalidateQueries({ queryKey: ["customers"] }); },
  });
  const rows = list.data ?? [];
  const totalOpen = rows.reduce((s, c) => s + Number(c.balance), 0);

  return (
    <>
      <PageHeader title="Clientes e fiado" actions={<Button onClick={() => setEdit({ ...EMPTY })}><Plus className="h-4 w-4" />Novo cliente</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "fiado", label: "Fiado em aberto" }, { id: "todos", label: "Todos os clientes" }]} />
      <div className="mb-3 flex items-center gap-3">
        <input className="input max-w-xs" placeholder="Buscar nome ou telefone" value={q} onChange={(e) => setQ(e.target.value)} />
        {tab === "fiado" && <div className="ml-auto text-sm">Total a receber: <span className="font-semibold">{brl(totalOpen)}</span></div>}
      </div>
      <Card padded={false}>
        {list.isLoading ? <Spinner /> : rows.length === 0 ? <Empty>Nenhum cliente.</Empty> : (
          <Table>
            <thead className="bg-slate-50"><tr><th className="th">Nome</th><th className="th">Telefone</th><th className="th text-right">Limite</th><th className="th text-right">Em aberto</th><th className="th">Desde</th><th className="th"></th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((c) => {
                const over = Number(c.balance) > Number(c.credit_limit);
                const age = c.oldest_open ? Math.floor((Date.now() - new Date(c.oldest_open).getTime()) / 86400000) : 0;
                return (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="td font-medium"><button className="hover:underline" onClick={() => setView(c)}>{c.name}</button></td>
                    <td className="td">{c.phone ?? "—"}</td>
                    <td className="td text-right tabular-nums">{brl(c.credit_limit)}</td>
                    <td className="td text-right tabular-nums">{Number(c.balance) > 0 ? <span className={over ? "font-semibold text-red-600" : ""}>{brl(c.balance)}</span> : "—"}</td>
                    <td className="td">{c.oldest_open ? <>{d(c.oldest_open)} {age > 30 && <Badge tone="red">{age} dias</Badge>}</> : "—"}</td>
                    <td className="td text-right">
                      {Number(c.balance) > 0 && c.phone && (
                        <a className="inline-flex items-center gap-1 text-xs text-emerald-700 hover:underline" target="_blank" rel="noopener noreferrer"
                          href={whatsappLink(c.phone, `Olá, ${c.name}! Consta em aberto ${brl(c.balance)} no seu fiado. Podemos combinar o pagamento?`)}>
                          <MessageCircle className="h-3.5 w-3.5" />Cobrar
                        </a>
                      )}
                      {user?.role !== "operador" && <button className="ml-3 text-xs text-slate-500 hover:underline" onClick={() => setEdit({ ...c, phone: c.phone ?? "", document: c.document ?? "", address: c.address ?? "" })}>Editar</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Editar cliente" : "Novo cliente"}
        footer={<Button onClick={() => edit && save.mutate(edit)} loading={save.isPending}>Salvar</Button>}>
        {edit && (
          <div className="space-y-3">
            <Field label="Nome"><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Telefone (WhatsApp)"><input className="input" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Field>
              <Field label="CPF"><input className="input" value={edit.document} onChange={(e) => setEdit({ ...edit, document: e.target.value })} /></Field>
            </div>
            <Field label="Endereço"><input className="input" value={edit.address} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /></Field>
            <Field label="Limite de fiado (R$)" hint="0 = não vende fiado. Somente gerente/administrador altera.">
              <input className="input" inputMode="decimal" disabled={user?.role === "operador"} value={edit.credit_limit} onChange={(e) => setEdit({ ...edit, credit_limit: e.target.value })} />
            </Field>
            <ErrorBox error={save.error} />
          </div>
        )}
      </Modal>
      {view && <Statement customer={view} onClose={() => setView(null)} />}
    </>
  );
}

function Statement({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const qc = useQueryClient();
  const st = useQuery({ queryKey: ["statement", customer.id], queryFn: () => get<any>(`/customers/${customer.id}/statement`) });
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("dinheiro");
  const pay = useMutation({
    mutationFn: () => post(`/customers/${customer.id}/payments`, { amount: parseNum(amount).toFixed(2), method }),
    onSuccess: () => { setAmount(""); qc.invalidateQueries({ queryKey: ["statement", customer.id] }); qc.invalidateQueries({ queryKey: ["customers"] }); qc.invalidateQueries({ queryKey: ["cash-current"] }); },
  });
  return (
    <Modal open onClose={onClose} title={customer.name} wide>
      {st.isLoading ? <Spinner /> : (
        <>
          <div className="mb-4 flex items-end gap-2 rounded-lg bg-slate-50 p-3">
            <div className="mr-auto"><div className="text-xs text-slate-500">Saldo em aberto</div><div className="text-2xl font-semibold tabular-nums">{brl(st.data.balance)}</div></div>
            {Number(st.data.balance) > 0 && (
              <>
                <Field label="Receber"><input className="input w-28" inputMode="decimal" placeholder={String(st.data.balance).replace(".", ",")} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
                <Field label="Forma">
                  <select className="input" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                    {(["dinheiro", "pix", "debito", "credito"] as PaymentMethod[]).map((m) => <option key={m} value={m}>{paymentLabel[m]}</option>)}
                  </select>
                </Field>
                <Button onClick={() => pay.mutate()} loading={pay.isPending} disabled={!(parseNum(amount) > 0)}>Receber</Button>
              </>
            )}
          </div>
          <ErrorBox error={pay.error} />
          <h4 className="mb-1 text-sm font-semibold">Compras no fiado</h4>
          <Table>
            <thead><tr><th className="th">Data</th><th className="th">Venda</th><th className="th text-right">Valor</th><th className="th text-right">Pago</th><th className="th">Situação</th></tr></thead>
            <tbody>{st.data.credits.map((c: any) => (
              <tr key={c.id}><td className="td">{dt(c.created_at)}</td><td className="td">{c.sale_number ? `#${c.sale_number}` : "—"}</td>
                <td className="td text-right tabular-nums">{brl(c.amount)}</td><td className="td text-right tabular-nums">{brl(c.paid_amount)}</td>
                <td className="td"><Badge tone={c.status === "aberto" ? "amber" : c.status === "pago" ? "green" : "slate"}>{c.status}</Badge></td></tr>
            ))}</tbody>
          </Table>
          <h4 className="mb-1 mt-4 text-sm font-semibold">Pagamentos</h4>
          <Table>
            <tbody>{st.data.payments.map((p: any) => (
              <tr key={p.id}><td className="td">{dt(p.created_at)}</td><td className="td">{paymentLabel[p.method]}</td><td className="td text-right tabular-nums">{brl(p.amount)}</td></tr>
            ))}</tbody>
          </Table>
        </>
      )}
    </Modal>
  );
}
