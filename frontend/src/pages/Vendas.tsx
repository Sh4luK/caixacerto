import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Field, Modal, PageHeader, Spinner, Table } from "../components/ui";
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
    onSuccess: (s) => { setSel(s); setReason(""); qc.invalidateQueries({ queryKey: ["sales"] }); qc.invalidateQueries({ queryKey: ["cash-current"] }); },
  });
  const rows = list.data ?? [];
  const total = rows.filter((s) => s.status === "concluida").reduce((a, s) => a + Number(s.total), 0);

  return (
    <>
      <PageHeader title="Vendas" subtitle="Consulta, reimpressão e cancelamento com estorno de estoque, caixa e fiado." />
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <Field label="De"><input type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Até"><input type="date" className="input" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        <Field label="Nº da venda"><input className="input w-32" inputMode="numeric" value={number} onChange={(e) => setNumber(e.target.value.replace(/\D/g, ""))} /></Field>
        <div className="ml-auto text-sm text-slate-600">{rows.length} vendas · <span className="font-semibold">{brl(total)}</span></div>
      </div>
      <Card padded={false}>
        {list.isLoading ? <Spinner /> : rows.length === 0 ? <Empty>Nenhuma venda no período.</Empty> : (
          <Table>
            <thead className="bg-slate-50"><tr><th className="th">Nº</th><th className="th">Data</th><th className="th">Operador</th><th className="th">Cliente</th><th className="th">Pagamento</th><th className="th text-right">Total</th><th className="th"></th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((s) => (
                <tr key={s.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setSel(s)}>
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
        footer={<Button variant="secondary" onClick={() => sel && printReceipt(sel, store)}><Printer className="h-4 w-4" />Reimprimir</Button>}>
        {sel && (
          <>
            <div className="mb-3 text-sm text-slate-600">{dt(sel.created_at)} · {sel.user_name}{sel.customer_name && ` · ${sel.customer_name}`}</div>
            <Table>
              <thead><tr><th className="th">Produto</th><th className="th text-right">Qtd</th><th className="th text-right">Preço</th><th className="th text-right">Total</th></tr></thead>
              <tbody>{sel.items.map((i, k) => (
                <tr key={k}><td className="td">{i.name}</td><td className="td text-right">{num(i.quantity)}</td>
                  <td className="td text-right tabular-nums">{brl(i.unit_price)}{Number(i.unit_price) < Number(i.list_price) && <span className="ml-1 text-xs text-amber-700">(tabela {brl(i.list_price)})</span>}</td>
                  <td className="td text-right tabular-nums">{brl(i.total)}</td></tr>
              ))}</tbody>
            </Table>
            <div className="mt-3 space-y-0.5 text-right text-sm">
              {Number(sel.discount) > 0 && <div>Desconto: -{brl(sel.discount)}</div>}
              <div className="text-lg font-semibold">Total {brl(sel.total)}</div>
              <div className="text-slate-500">{sel.payments.map((p) => `${paymentLabel[p.method]} ${brl(p.amount)}`).join(" + ")}{Number(sel.change_given) > 0 && ` · troco ${brl(sel.change_given)}`}</div>
            </div>
            {sel.status === "cancelada" ? (
              <div className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">Cancelada em {dt(sel.cancelled_at)}: {sel.cancel_reason}</div>
            ) : (
              <div className="mt-4 rounded-lg border border-slate-200 p-3">
                <div className="mb-2 text-sm font-medium">Cancelar venda</div>
                <p className="mb-2 text-xs text-slate-500">Devolve os itens ao estoque, estorna o dinheiro do seu caixa aberto e cancela o fiado (se ainda não recebido).</p>
                <div className="flex gap-2">
                  <input className="input" placeholder="Motivo (obrigatório)" value={reason} onChange={(e) => setReason(e.target.value)} />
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
