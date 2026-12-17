import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Plus } from "lucide-react";
import { useState } from "react";
import { ActionBar, Badge, Button, Card, Empty, ErrorBox, Field, List, ListItem, Modal, PageHeader, Spinner, Stat, Table, Tabs } from "../components/ui";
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
      <PageHeader title="Clientes e fiado" actions={<Button className="hidden sm:inline-flex" onClick={() => setEdit({ ...EMPTY })}><Plus className="h-4 w-4" />Novo cliente</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "fiado", label: "Fiado em aberto" }, { id: "todos", label: "Todos os clientes" }]} />
      {tab === "fiado" && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat dark label="Total a receber" value={brl(totalOpen)} hint={`${rows.length} clientes`} />
        </div>
      )}
      <div className="sticky top-[calc(env(safe-area-inset-top)+3.75rem)] z-20 -mx-4 mb-4 px-4 py-2 sm:static sm:mx-0 sm:p-0 lg:top-0">
        <input className="input w-full rounded-full px-5 py-3 shadow-sm sm:max-w-xs sm:py-2.5" type="search" enterKeyHint="search" autoComplete="off" aria-label="Buscar cliente" placeholder="Buscar nome ou telefone" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="sm:hidden">{list.isLoading ? <Spinner /> : rows.length === 0 ? <Card><Empty>Nenhum cliente.</Empty></Card> : (
        <List>
          {rows.map((c) => {
            const over = Number(c.balance) > Number(c.credit_limit);
            const age = c.oldest_open ? Math.floor((Date.now() - new Date(c.oldest_open).getTime()) / 86400000) : 0;
            const debt = Number(c.balance) > 0;
            return (
              <ListItem key={c.id} onClick={() => setView(c)}
                title={c.name}
                subtitle={c.phone ?? "Sem telefone"}
                meta={<>
                  {c.oldest_open && <Badge tone={age > 30 ? "red" : "slate"}>desde {d(c.oldest_open)}{age > 30 && ` · ${age} dias`}</Badge>}
                  <Badge>limite {brl(c.credit_limit)}</Badge>
                </>}
                right={<div className={"font-display text-lg font-bold tabular-nums " + (debt ? (over ? "text-red-600" : "text-ink") : "text-slate-400")}>{debt ? brl(c.balance) : "—"}</div>}
                actions={(debt && c.phone) || user?.role !== "operador" ? <>
                  {debt && c.phone && (
                    <a className="press inline-flex min-h-[44px] items-center gap-1 rounded-full bg-brand-100 px-4 text-sm font-medium text-brand-800"
                      target="_blank" rel="noopener noreferrer"
                      href={whatsappLink(c.phone, `Olá, ${c.name}! Consta em aberto ${brl(c.balance)} no seu fiado. Podemos combinar o pagamento?`)}>
                      <MessageCircle className="h-4 w-4" />Cobrar
                    </a>
                  )}
                  {user?.role !== "operador" && (
                    <button type="button" className="press inline-flex min-h-[44px] items-center rounded-full border border-ink/20 px-4 text-sm font-medium text-ink"
                      onClick={() => setEdit({ ...c, phone: c.phone ?? "", document: c.document ?? "", address: c.address ?? "" })}>Editar</button>
                  )}
                </> : undefined} />
            );
          })}
        </List>
      )}</div>
      <div className="h-20 sm:hidden" />
      <ActionBar className="sm:hidden">
        <Button className="w-full" size="lg" onClick={() => setEdit({ ...EMPTY })}><Plus className="h-5 w-5" />Novo cliente</Button>
      </ActionBar>
      <Card padded={false} className="hidden sm:block">
        {list.isLoading ? <Spinner /> : rows.length === 0 ? <Empty>Nenhum cliente.</Empty> : (
          <Table>
            <thead><tr><th className="th">Nome</th><th className="th">Telefone</th><th className="th text-right">Limite</th><th className="th text-right">Em aberto</th><th className="th">Desde</th><th className="th"></th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((c) => {
                const over = Number(c.balance) > Number(c.credit_limit);
                const age = c.oldest_open ? Math.floor((Date.now() - new Date(c.oldest_open).getTime()) / 86400000) : 0;
                return (
                  <tr key={c.id} className="hover:bg-canvas">
                    <td className="td font-medium"><button className="hover:underline" onClick={() => setView(c)}>{c.name}</button></td>
                    <td className="td">{c.phone ?? "—"}</td>
                    <td className="td text-right tabular-nums">{brl(c.credit_limit)}</td>
                    <td className="td text-right tabular-nums">{Number(c.balance) > 0 ? <span className={over ? "font-semibold text-red-600" : ""}>{brl(c.balance)}</span> : "—"}</td>
                    <td className="td">{c.oldest_open ? <>{d(c.oldest_open)} {age > 30 && <Badge tone="red">{age} dias</Badge>}</> : "—"}</td>
                    <td className="td text-right">
                      {Number(c.balance) > 0 && c.phone && (
                        <a className="inline-flex min-h-[32px] items-center gap-1 rounded-full bg-brand-100 px-3 text-xs font-medium text-brand-800 hover:bg-brand-200" target="_blank" rel="noopener noreferrer"
                          href={whatsappLink(c.phone, `Olá, ${c.name}! Consta em aberto ${brl(c.balance)} no seu fiado. Podemos combinar o pagamento?`)}>
                          <MessageCircle className="h-3.5 w-3.5" />Cobrar
                        </a>
                      )}
                      {user?.role !== "operador" && <button className="ml-2 inline-flex min-h-[32px] items-center rounded-full border border-ink/20 px-3 text-xs font-medium text-ink hover:border-ink/50" onClick={() => setEdit({ ...c, phone: c.phone ?? "", document: c.document ?? "", address: c.address ?? "" })}>Editar</button>}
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
            <Field label="Nome"><input className="input rounded-full" autoComplete="name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Telefone (WhatsApp)"><input className="input rounded-full" type="tel" autoComplete="tel" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Field>
              <Field label="CPF"><input className="input rounded-full" inputMode="numeric" value={edit.document} onChange={(e) => setEdit({ ...edit, document: e.target.value })} /></Field>
            </div>
            <Field label="Endereço"><input className="input rounded-full" value={edit.address} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /></Field>
            <Field label="Limite de fiado (R$)" hint="0 = não vende fiado. Somente gerente/administrador altera.">
              <input className="input rounded-full" inputMode="decimal" disabled={user?.role === "operador"} value={edit.credit_limit} onChange={(e) => setEdit({ ...edit, credit_limit: e.target.value })} />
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
          <div className="mb-4 flex flex-wrap items-end gap-2 rounded-3xl bg-white p-4 [&>label]:min-w-0">
            <div className="mr-auto w-full sm:w-auto"><div className="text-xs text-slate-500">Saldo em aberto</div><div className="display text-4xl tabular-nums">{brl(st.data.balance)}</div></div>
            {Number(st.data.balance) > 0 && (
              <>
                <Field label="Receber"><input className="input w-32 rounded-full" inputMode="decimal" placeholder={String(st.data.balance).replace(".", ",")} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
                <Field label="Forma">
                  <select className="input rounded-full" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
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
