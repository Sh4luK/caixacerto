import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActionBar, Badge, Button, Card, ErrorBox, Field, List, ListItem, Modal, PageHeader, Spinner, Stat, Table } from "../components/ui";
import { get, post } from "../lib/api";
import { brl, dt, parseNum, paymentLabel } from "../lib/format";
import type { CashSummary } from "../lib/types";

export default function Caixa() {
  const qc = useQueryClient();
  const cur = useQuery({ queryKey: ["cash-current"], queryFn: () => get<{ session: CashSummary | null }>("/cash/current") });
  const hist = useQuery({ queryKey: ["cash-sessions"], queryFn: () => get<CashSummary[]>("/cash/sessions?limit=30") });
  const [opening, setOpening] = useState("");
  const [move, setMove] = useState<null | "suprimento" | "sangria">(null);
  const [moveVal, setMoveVal] = useState("");
  const [moveNote, setMoveNote] = useState("");
  const [closing, setClosing] = useState(false);
  const [counted, setCounted] = useState("");
  const [result, setResult] = useState<CashSummary | null>(null);
  const inv = () => { qc.invalidateQueries({ queryKey: ["cash-current"] }); qc.invalidateQueries({ queryKey: ["cash-sessions"] }); };

  const open = useMutation({ mutationFn: () => post("/cash/open", { opening_amount: (parseNum(opening) || 0).toFixed(2) }), onSuccess: inv });
  const mv = useMutation({
    mutationFn: () => post("/cash/movements", { kind: move, amount: parseNum(moveVal).toFixed(2), note: moveNote || null }),
    onSuccess: () => { setMove(null); setMoveVal(""); setMoveNote(""); inv(); },
  });
  const close = useMutation({
    mutationFn: () => post<CashSummary>("/cash/close", { counted_amount: (parseNum(counted) || 0).toFixed(2) }),
    onSuccess: (r) => { setClosing(false); setCounted(""); setResult(r); inv(); },
  });

  if (cur.isLoading) return <Spinner />;
  const s = cur.data?.session;

  return (
    <>
      <PageHeader title="Caixa" subtitle="Abertura, suprimento, sangria e fechamento do seu turno." />
      {!s ? (
        <Card title="Abrir caixa" className="max-w-md">
          <Field label="Dinheiro inicial (troco)"><input className="input rounded-full" inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} placeholder="0,00" /></Field>
          <div className="mt-3"><ErrorBox error={open.error} /></div>
          <Button size="lg" className="mt-3 w-full" onClick={() => open.mutate()} loading={open.isPending}>Abrir caixa</Button>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat dark label="Dinheiro esperado na gaveta" value={brl(s.expected_cash)} hint={`Abertura ${brl(s.opening_amount)}`} />
            <Stat label="Vendas do turno" value={brl(s.sales_total)} hint={`${s.sales_count} vendas`} />
            <Stat label="Suprimentos / Sangrias" value={`${brl(s.movements.suprimento)} / ${brl(s.movements.sangria)}`} />
            <Stat label="Fiado recebido em dinheiro" value={brl(s.movements.recebimento_fiado)} hint={Number(s.movements.estorno) ? `Estornos ${brl(s.movements.estorno)}` : undefined} />
          </div>
          <Card className="mt-4" title={`Turno aberto em ${dt(s.opened_at)}`}
            actions={<div className="hidden flex-wrap justify-end gap-2 lg:flex">
              <Button variant="secondary" onClick={() => setMove("suprimento")}>Suprimento</Button>
              <Button variant="secondary" onClick={() => setMove("sangria")}>Sangria</Button>
              <Button onClick={() => setClosing(true)}>Fechar caixa</Button>
            </div>}>
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
              {Object.entries(s.sales_by_method).map(([k, v]) => (
                <div key={k} className="rounded-2xl bg-canvas p-3"><div className="text-xs text-slate-500">{paymentLabel[k]}</div><div className="font-semibold tabular-nums">{brl(v)}</div></div>
              ))}
            </div>
            <p className="mt-3 text-xs text-slate-500">Esperado = abertura + vendas em dinheiro (líquidas de troco) + suprimentos + fiado recebido em dinheiro − sangrias − estornos.</p>
          </Card>
          <div className="h-20 lg:hidden" aria-hidden />
          <ActionBar className="lg:hidden">
            <Button variant="glass" className="min-w-0 flex-1 px-2" onClick={() => setMove("suprimento")}>Suprimento</Button>
            <Button variant="glass" className="min-w-0 flex-1 px-2" onClick={() => setMove("sangria")}>Sangria</Button>
            <Button className="min-w-0 flex-1 px-2" onClick={() => setClosing(true)}>Fechar caixa</Button>
          </ActionBar>
        </>
      )}

      <h2 className="mb-2 mt-6 px-1 font-display text-lg font-semibold tracking-tight sm:hidden">Fechamentos recentes</h2>
      <List className="sm:hidden">
        {hist.data?.filter((h) => h.status === "fechado").map((h) => (
          <ListItem key={h.id} title={`${h.operator} · ${brl(h.sales_total)}`} subtitle={`${dt(h.opened_at)} → ${dt(h.closed_at)}`}
            meta={<span className="text-xs text-slate-500">Esperado {brl(h.expected_cash)} · Contado {brl(h.counted_amount)}</span>}
            right={Math.abs(Number(h.difference)) < 0.01 ? <Badge tone="green">ok</Badge> : <Badge tone={Number(h.difference) < 0 ? "red" : "amber"}>{brl(h.difference)}</Badge>} />
        ))}
      </List>
      <Card className="mt-6 hidden sm:block" title="Fechamentos recentes" padded={false}>
        <Table>
          <thead><tr><th className="th">Operador</th><th className="th">Abertura</th><th className="th">Fechamento</th><th className="th text-right">Vendas</th><th className="th text-right">Esperado</th><th className="th text-right">Contado</th><th className="th text-right">Diferença</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {hist.data?.filter((h) => h.status === "fechado").map((h) => (
              <tr key={h.id}>
                <td className="td">{h.operator}</td><td className="td">{dt(h.opened_at)}</td><td className="td">{dt(h.closed_at)}</td>
                <td className="td text-right tabular-nums">{brl(h.sales_total)}</td>
                <td className="td text-right tabular-nums">{brl(h.expected_cash)}</td><td className="td text-right tabular-nums">{brl(h.counted_amount)}</td>
                <td className="td text-right">{Math.abs(Number(h.difference)) < 0.01 ? <Badge tone="green">ok</Badge> : <Badge tone={Number(h.difference) < 0 ? "red" : "amber"}>{brl(h.difference)}</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>

      <Modal open={!!move} onClose={() => setMove(null)} title={move === "sangria" ? "Sangria (retirada)" : "Suprimento (entrada)"}
        footer={<Button onClick={() => mv.mutate()} loading={mv.isPending} disabled={!(parseNum(moveVal) > 0)}>Confirmar</Button>}>
        <div className="space-y-3">
          <Field label="Valor"><input className="input rounded-full" inputMode="decimal" autoFocus value={moveVal} onChange={(e) => setMoveVal(e.target.value)} /></Field>
          <Field label="Observação"><input className="input rounded-full" value={moveNote} onChange={(e) => setMoveNote(e.target.value)} /></Field>
          <ErrorBox error={mv.error} />
        </div>
      </Modal>

      <Modal open={closing} onClose={() => setClosing(false)} title="Fechar caixa"
        footer={<Button onClick={() => close.mutate()} loading={close.isPending} disabled={counted === ""}>Fechar caixa</Button>}>
        <p className="mb-3 text-sm text-slate-600">Conte o dinheiro da gaveta e informe o total. O sistema compara com o valor esperado só depois da contagem.</p>
        <Field label="Dinheiro contado"><input className="input rounded-full text-lg" inputMode="decimal" autoFocus value={counted} onChange={(e) => setCounted(e.target.value)} /></Field>
        <div className="mt-3"><ErrorBox error={close.error} /></div>
      </Modal>

      <Modal open={!!result} onClose={() => setResult(null)} title="Caixa fechado" footer={<Button onClick={() => window.print()}>Imprimir</Button>}>
        {result && (
          <dl className="grid grid-cols-2 gap-y-1 text-sm">
            <dt>Abertura</dt><dd className="text-right tabular-nums">{brl(result.opening_amount)}</dd>
            <dt>Vendas em dinheiro</dt><dd className="text-right tabular-nums">{brl(result.cash_sales)}</dd>
            <dt>Suprimentos</dt><dd className="text-right tabular-nums">{brl(result.movements.suprimento)}</dd>
            <dt>Fiado recebido</dt><dd className="text-right tabular-nums">{brl(result.movements.recebimento_fiado)}</dd>
            <dt>Sangrias</dt><dd className="text-right tabular-nums">-{brl(result.movements.sangria)}</dd>
            <dt>Estornos</dt><dd className="text-right tabular-nums">-{brl(result.movements.estorno)}</dd>
            <dt className="font-semibold">Esperado</dt><dd className="text-right font-semibold tabular-nums">{brl(result.expected_cash)}</dd>
            <dt>Contado</dt><dd className="text-right tabular-nums">{brl(result.counted_amount)}</dd>
            <dt className="font-semibold">Diferença</dt><dd className={`text-right font-semibold tabular-nums ${Number(result.difference) < 0 ? "text-red-600" : ""}`}>{brl(result.difference)}</dd>
          </dl>
        )}
      </Modal>
    </>
  );
}
