import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Sparkles } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { Link } from "react-router-dom";
import { RevenueProfitChart } from "../components/charts";
import InsightCard from "../components/InsightCard";
import { Card, PageHeader, Spinner, Stat } from "../components/ui";
import { get } from "../lib/api";
import { useAuth } from "../lib/auth";
import { brl, pct } from "../lib/format";
import type { Insight, Kpis } from "../lib/types";

interface Dash {
  today: Kpis; same_day_last_week: Kpis; month?: Kpis;
  last_30?: { date: string; revenue: string; profit: string; count: number }[];
  insights?: { total: number; alta: number; impact: string; top: Insight[] };
}

function delta(cur: string | number, prev: string | number) {
  const c = Number(cur), p = Number(prev);
  if (!p) return { text: "sem base de comparação", tone: null as null };
  const d = ((c - p) / p) * 100;
  return { text: `${d >= 0 ? "+" : ""}${d.toFixed(0)}% vs. mesmo dia da semana passada`, tone: d >= 0 ? ("up" as const) : ("down" as const) };
}

export default function Dashboard() {
  const { user, can } = useAuth();
  const dash = useQuery({ queryKey: ["dashboard"], queryFn: () => get<Dash>("/dashboard"), refetchInterval: 60_000 });
  const briefing = useQuery({
    queryKey: ["briefing"], queryFn: () => get<{ content: string; generated_by: string }>("/advisor/briefing"),
    enabled: can("assessora"), staleTime: 5 * 60_000,
  });
  if (dash.isLoading || !dash.data) return <Spinner />;
  const { today, same_day_last_week: lw, month, insights } = dash.data;
  const dRev = delta(today.revenue, lw.revenue);

  return (
    <>
      <PageHeader title={`Olá, ${user?.name.split(" ")[0]}`} subtitle={new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Faturamento hoje" value={brl(today.revenue)} hint={dRev.text} tone={dRev.tone} />
        <Stat label="Vendas hoje" value={today.sales_count} hint={`Ticket médio ${brl(today.avg_ticket)}`} />
        <Stat label="Lucro bruto hoje" value={brl(today.gross_profit)} hint={`Margem ${pct(today.margin_pct)}`} />
        {month ? <Stat label="Faturamento no mês" value={brl(month.revenue)} hint={`Lucro bruto ${brl(month.gross_profit)} (${pct(month.margin_pct)})`} />
          : <Stat label="Cancelamentos hoje" value={today.cancelled_count} hint={brl(today.cancelled_value)} />}
      </div>

      {can("assessora") && insights && (
        <div className="mt-6 grid gap-6 lg:grid-cols-5">
          <div className="lg:col-span-3">
            <Card title={<span className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-violet-600" /> Briefing da Assessora</span>}
              actions={<Link to="/assessora" className="flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">Abrir Assessora <ArrowRight className="h-3.5 w-3.5" /></Link>}>
              {briefing.isLoading ? <Spinner /> : (
                <div className="prose-assessora text-sm leading-relaxed text-slate-700"><ReactMarkdown>{briefing.data?.content ?? ""}</ReactMarkdown></div>
              )}
              <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 text-center">
                <div><div className="text-lg font-semibold tabular-nums">{insights.total}</div><div className="text-xs text-slate-500">recomendações abertas</div></div>
                <div><div className="text-lg font-semibold tabular-nums text-red-600">{insights.alta}</div><div className="text-xs text-slate-500">urgentes</div></div>
                <div><div className="text-lg font-semibold tabular-nums">{brl(insights.impact)}</div><div className="text-xs text-slate-500">valor em jogo</div></div>
              </div>
            </Card>
            {dash.data.last_30 && (
              <Card title="Últimos 30 dias" className="mt-6">
                <RevenueProfitChart data={dash.data.last_30} />
              </Card>
            )}
          </div>
          <div className="space-y-3 lg:col-span-2">
            <h2 className="text-sm font-semibold text-slate-700">Prioridades agora</h2>
            {insights.top.length === 0 && <p className="text-sm text-slate-500">Nada urgente. Operação sob controle.</p>}
            {insights.top.map((i) => <InsightCard key={i.id} insight={i} compact />)}
          </div>
        </div>
      )}

      {!can("assessora") && (
        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          {[["/pdv", "Vender"], ["/caixa", "Caixa"], ["/clientes", "Clientes e fiado"]].map(([to, label]) => (
            <Link key={to} to={to} className="rounded-xl border border-slate-200 bg-white p-5 font-medium shadow-sm hover:border-brand-600">{label}</Link>
          ))}
        </div>
      )}
    </>
  );
}
