import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { HBars, RevenueProfitChart, VBars } from "../components/charts";
import { Card, ErrorBox, PageHeader, Spinner, Stat, Table } from "../components/ui";
import { get } from "../lib/api";
import { useAuth } from "../lib/auth";
import { brl, daysAgo, num, paymentLabel, pct, today } from "../lib/format";

const WD = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const delta = (v: string | null | undefined) => (v === null || v === undefined ? undefined : { text: `${Number(v) > 0 ? "+" : ""}${pct(v)} vs período anterior`, tone: Number(v) >= 0 ? ("up" as const) : ("down" as const) });

export default function Relatorios() {
  const { units } = useAuth();
  const [start, setStart] = useState(daysAgo(29));
  const [end, setEnd] = useState(today());
  const [all, setAll] = useState(false);
  const q = useQuery({ queryKey: ["summary", start, end, all], queryFn: () => get<any>(`/reports/summary?start=${start}&end=${end}&all_units=${all}`) });
  const s = q.data;
  const k = s?.period;
  const preset = (n: number) => { setStart(daysAgo(n - 1)); setEnd(today()); };

  return (
    <>
      <PageHeader title="Relatórios" subtitle="Faturamento, lucro bruto real (custo gravado em cada venda) e comparação com o período anterior de mesmo tamanho." />
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:order-last sm:mx-0 sm:overflow-visible sm:px-0">
          {[7, 30, 90].map((n) => <button key={n} className="chip press min-h-[44px] shrink-0 py-2.5" onClick={() => preset(n)}>{n} dias</button>)}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-2">
          <input type="date" className="input min-w-0 rounded-full px-4 sm:w-auto sm:px-5" aria-label="Início" value={start} max={end} onChange={(e) => setStart(e.target.value)} />
          <input type="date" className="input min-w-0 rounded-full px-4 sm:w-auto sm:px-5" aria-label="Fim" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
        </div>
        {units.filter((u) => u.kind === "loja").length > 1 && <label className="flex min-h-[44px] items-center gap-2 text-sm sm:ml-2"><input type="checkbox" className="h-5 w-5" checked={all} onChange={(e) => setAll(e.target.checked)} />Todas as unidades</label>}
      </div>
      <ErrorBox error={q.error} />
      {q.isLoading || !s ? <Spinner /> : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 [&>div]:min-w-0 [&>div]:p-4 sm:[&>div]:p-5 [&_.font-display]:text-xl sm:[&_.font-display]:text-3xl">
            <Stat dark label="Faturamento" value={brl(k.revenue)} hint={delta(s.deltas.revenue)?.text} tone={delta(s.deltas.revenue)?.tone} />
            <Stat label="Lucro bruto" value={brl(k.gross_profit)} hint={`Margem ${pct(k.margin_pct)} · ${delta(s.deltas.gross_profit)?.text ?? ""}`} tone={delta(s.deltas.gross_profit)?.tone} />
            <Stat label="Vendas" value={num(k.sales_count)} hint={`Ticket médio ${brl(k.avg_ticket)}`} tone={delta(s.deltas.sales_count)?.tone} />
            <Stat label="Descontos e cancelamentos" value={brl(k.discounts)} hint={`${k.cancelled_count} cancelamentos (${brl(k.cancelled_value)})`} />
          </div>
          <Card title="Faturamento e lucro bruto por dia" className="[&>div]:!px-3 sm:[&>div]:!px-5"><RevenueProfitChart data={s.by_day} height={240} /></Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Faturamento por hora"><VBars data={s.by_hour.map((h: any) => ({ label: `${h.hour}h`, value: Number(h.revenue) }))} /></Card>
            <Card title="Faturamento por dia da semana"><VBars data={s.by_weekday.map((w: any) => ({ label: WD[w.weekday], value: Number(w.revenue) }))} /></Card>
            <Card title="Faturamento por categoria"><HBars data={s.by_category.map((c: any) => ({ label: c.category, value: Number(c.revenue) }))} /></Card>
            <Card title="Formas de pagamento"><HBars data={s.by_payment.map((p: any) => ({ label: paymentLabel[p.method] ?? p.method, value: Number(p.amount) }))} /></Card>
          </div>
          <Card title="Margem por categoria" padded={false} className="overflow-hidden">
            <Table>
              <thead className="bg-canvas/70"><tr><th className="th">Categoria</th><th className="th text-right">Faturamento</th><th className="th text-right">Lucro bruto</th><th className="th text-right">Margem</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{s.by_category.map((c: any) => <tr key={c.category}><td className="td">{c.category}</td><td className="td text-right tabular-nums">{brl(c.revenue)}</td><td className="td text-right tabular-nums">{brl(c.profit)}</td><td className="td text-right">{pct(c.margin_pct)}</td></tr>)}</tbody>
            </Table>
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Produtos mais vendidos" padded={false} className="overflow-hidden">
              <Table>
                <thead className="bg-canvas/70"><tr><th className="th">Produto</th><th className="th text-right">Qtd</th><th className="th text-right">Faturamento</th><th className="th text-right">Margem</th></tr></thead>
                <tbody className="divide-y divide-slate-100">{s.top_products.map((p: any) => <tr key={p.product_id}><td className="td">{p.name}</td><td className="td text-right">{num(p.quantity)}</td><td className="td text-right tabular-nums">{brl(p.revenue)}</td><td className={`td text-right ${Number(p.margin_pct) < 0 ? "text-red-600" : ""}`}>{pct(p.margin_pct)}</td></tr>)}</tbody>
              </Table>
            </Card>
            <Card title="Desempenho por operador" padded={false} className="overflow-hidden">
              <Table>
                <thead className="bg-canvas/70"><tr><th className="th">Operador</th><th className="th text-right">Vendas</th><th className="th text-right">Faturamento</th><th className="th text-right">Descontos</th><th className="th text-right">Cancel.</th></tr></thead>
                <tbody className="divide-y divide-slate-100">{s.by_operator.map((o: any) => <tr key={o.user_id}><td className="td">{o.name}</td><td className="td text-right">{o.count}</td><td className="td text-right tabular-nums">{brl(o.revenue)}</td><td className="td text-right tabular-nums">{brl(o.discounts)}</td><td className="td text-right">{o.cancelled}</td></tr>)}</tbody>
              </Table>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
