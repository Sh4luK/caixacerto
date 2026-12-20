import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { useState } from "react";
import { BoletoList } from "../components/Boletos";
import SalePdfButton from "../components/SalePdfButton";
import { Badge, Button, Card, Empty, ErrorBox, Field, List, ListItem, Modal, PageHeader, Spinner, Table } from "../components/ui";
import { get, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { brl, daysAgo, dt, num, paymentLabel, today } from "../lib/format";
import type { Sale } from "../lib/types";
import { printReceipt } from "./PDV";

export default function Vendas() {
  const { store } = useAuth();
  const qc = useQueryClient();
  const [start, setStart] = useState(daysAgo(1));
  const [end, setEnd] = useState(today());
  const [number, setNumber] = useState("");
  const [sel, setSel] = useState<Sale | null>(null);
  const [reason, setReason] = useState("");
  const params = number ? `number=${number}` : `start=${start}&end=${end}&limit=300`;
  const list = useQuery({ queryKey: ["sales", params], queryFn: () => get<Sale[]>(`/sales?${params}`) });
  const cancel = useMutation({
    mutationFn: () => post<Sale>(`/sales/${sel!.id}/cancel`, { reason }),
    onSuccess: (s) => { setSel(s); setReason(""); qc.invalidateQueries({ queryKey: ["sales"] }); qc.invalidateQueries({ queryKey: ["cash-current"] }); qc.invalidateQueries({ queryKey: ["boletos"] }); qc.invalidateQueries({ queryKey: ["orders"] }); },
  });
  const rows = list.data ?? [];
  const total = rows.filter((s) => s.status === "concluida").reduce((a, s) => a + Number(s.total), 0);

  return (
    <>
      <PageHeader title="Vendas" subtitle="Consulta, reimpressão e cancelamento com estorno de estoque, caixa e fiado." />
      <div className="mb-5 grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
        <Field label="De"><input type="date" className="input min-w-0 rounded-full" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Até"><input type="date" className="input min-w-0 rounded-full" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        <div className="col-span-2 sm:col-span-1"><Field label="Nº da venda"><input className="input w-full rounded-full sm:w-32" inputMode="numeric" pattern="[0-9]*" placeholder="Buscar por número" value={number} onChange={(e) => setNumber(e.target.value.replace(/\D/g, ""))} /></Field></div>
        <div className="col-span-2 rounded-full bg-ink px-5 py-3 text-center text-sm text-white sm:col-span-1 sm:ml-auto sm:py-2.5">{rows.length} vendas · <span className="font-semibold">{brl(total)}</span></div>
      </div>
      <div className="sm:hidden">{list.isLoading ? <Spinner /> : rows.length === 0 ? <Card><Empty>Nenhuma venda no período.</Empty></Card> : (
        <List>
          {rows.map((s) => (
            <ListItem key={s.id} onClick={() => setSel(s)}
              title={<>#{s.number}{s.customer_name ? ` · ${s.customer_name}` : ""}</>}
              subtitle={`${dt(s.created_at)} · ${s.user_name}`}
              meta={<><Badge>{s.payments.map((p) => paymentLabel[p.method]).join(" + ")}</Badge>{s.status === "cancelada" && <Badge tone="red">cancelada</Badge>}</>}
              right={<div className={s.status === "cancelada" ? "font-semibold tabular-nums text-slate-400 line-through" : "font-semibold tabular-nums"}>{brl(s.total)}</div>} />
          ))}
        </List>
      )}</div>
      <Card padded={false} className="hidden sm:block">
        {list.isLoading ? <Spinner /> : rows.length === 0 ? <Empty>Nenhuma venda no período.</Empty> : (
          <Table>
            <thead><tr><th className="th">Nº</th><th className="th">Data</th><th className="th">Operador</th><th className="th">Cliente</th><th className="th">Pagamento</th><th className="th text-right">Total</th><th className="th"></th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((s) => (
                <tr key={s.id} className="cursor-pointer hover:bg-canvas" onClick={() => setSel(s)}>
                  <td className="td font-medium">#{s.number}</td><td className="td">{dt(s.created_at)}</td><td className="td">{s.user_name}</td>
                  <td className="td">{s.customer_name ?? "—"}</td><td className="td">{s.payments.map((p) => paymentLabel[p.method]).join(" + ")}</td>
                  <td className="td text-right tabular-nums">{brl(s.total)}</td>
                  <td className="td">{s.status === "cancelada" && <Badge tone="red">cancelada</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Modal open={!!sel} onClose={() => setSel(null)} title={`Venda #${sel?.number}`} wide
        footer={<><Button variant="secondary" onClick={() => sel && printReceipt(sel, store)}><Printer className="h-4 w-4" />Reimprimir cupom</Button>{sel && <SalePdfButton key={sel.id} sale={sel} variant="primary" />}</>}>
        {sel && (
          <>
            <div className="mb-3 text-sm text-slate-600">{dt(sel.created_at)} · {sel.user_name}{sel.customer_name && ` · ${sel.customer_name}`}</div>
            <div className="divide-y divide-slate-100 rounded-3xl bg-white sm:hidden">
              {sel.items.map((i, k) => (
                <div key={k} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0"><div className="font-medium">{i.name}</div>
                    <div className="text-xs text-slate-500">{num(i.quantity)} × {brl(i.unit_price)}{Number(i.unit_price) < Number(i.list_price) && <span className="ml-1 text-amber-700">(tabela {brl(i.list_price)})</span>}</div></div>
                  <div className="shrink-0 font-semibold tabular-nums">{brl(i.total)}</div>
                </div>
              ))}
            </div>
            <div className="hidden sm:block"><Table>
              <thead><tr><th className="th">Produto</th><th className="th text-right">Qtd</th><th className="th text-right">Preço</th><th className="th text-right">Total</th></tr></thead>
              <tbody>{sel.items.map((i, k) => (
                <tr key={k}><td className="td">{i.name}</td><td className="td text-right">{num(i.quantity)}</td>
                  <td className="td text-right tabular-nums">{brl(i.unit_price)}{Number(i.unit_price) < Number(i.list_price) && <span className="ml-1 text-xs text-amber-700">(tabela {brl(i.list_price)})</span>}</td>
                  <td className="td text-right tabular-nums">{brl(i.total)}</td></tr>
              ))}</tbody>
            </Table></div>
            <div className="mt-3 space-y-0.5 text-right text-sm">
              {Number(sel.discount) > 0 && <div>Desconto: -{brl(sel.discount)}</div>}
              <div className="display text-3xl">Total {brl(sel.total)}</div>
              <div className="text-slate-500">{sel.payments.map((p) => `${paymentLabel[p.method]} ${brl(p.amount)}`).join(" + ")}{Number(sel.change_given) > 0 && ` · troco ${brl(sel.change_given)}`}</div>
            </div>
            <BoletoList boletos={sel.boletos ?? []} onChange={(nb) => setSel({ ...sel, boletos: sel.boletos.map((x) => (x.id === nb.id ? nb : x)) })} />
            {sel.status === "cancelada" ? (
              <div className="mt-4 rounded-2xl bg-red-50 p-4 text-sm text-red-800">Cancelada em {dt(sel.cancelled_at)}: {sel.cancel_reason}</div>
            ) : (
              <div className="mt-4 rounded-3xl border border-ink/15 p-4">
                <div className="mb-2 text-sm font-medium">Cancelar venda</div>
                <p className="mb-2 text-xs text-slate-500">Devolve os itens ao estoque, estorna o dinheiro do seu caixa aberto, cancela o fiado (se ainda não recebido) e cancela os boletos. Se houver boleto pago, o cancelamento é recusado.</p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input className="input rounded-full" placeholder="Motivo (obrigatório)" value={reason} onChange={(e) => setReason(e.target.value)} />
                  <Button variant="danger" disabled={reason.trim().length < 5} loading={cancel.isPending} onClick={() => cancel.mutate()}>Cancelar</Button>
                </div>
                <div className="mt-2"><ErrorBox error={cancel.error} /></div>
              </div>
            )}
          </>
        )}
      </Modal>
    </>
  );
}
