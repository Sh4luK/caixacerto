import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ArrowUpRight, Sparkles } from "lucide-react";
import { useState } from "react";
import ReactMarkdown from "react-markdown";
import { Link } from "react-router-dom";
import { RevenueProfitChart } from "../components/charts";
import InsightCard from "../components/InsightCard";
import { Card, LeafPanel, Spinner } from "../components/ui";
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
  const [briefOpen, setBriefOpen] = useState(false);
  if (dash.isLoading || !dash.data) return <Spinner />;
  const { today, same_day_last_week: lw, month, insights } = dash.data;
  const dRev = delta(today.revenue, lw.revenue);

  const glassStat = (label: string, value: React.ReactNode, hint: React.ReactNode) => (
    <div className="glass min-w-[68%] shrink-0 snap-start p-4 min-[480px]:min-w-[40%] sm:min-w-0 sm:shrink sm:p-4">
      <div className="text-xs font-medium text-white/75">{label}</div>
      <div className="mt-1.5 font-display whitespace-nowrap text-lg font-bold tabular-nums tracking-tight min-[400px]:text-xl sm:text-2xl 2xl:text-3xl">{value}</div>
      <div className="mt-1 text-xs text-white/70">{hint}</div>
    </div>
  );

  return (
    <>
      <LeafPanel className="mb-4 sm:mb-6">
        <p className="text-sm font-medium capitalize text-white/80">{new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })}</p>
        <h1 className="display mb-4 mt-1.5 break-words text-4xl sm:mb-12 sm:mt-3 sm:text-8xl">Olá, {user?.name.split(" ")[0]}</h1>
        <div className="no-scrollbar -mx-5 flex snap-x snap-mandatory gap-3 overflow-x-auto px-5 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 xl:grid-cols-4">
          {glassStat("Faturamento hoje", brl(today.revenue), dRev.text)}
          {glassStat("Vendas hoje", today.sales_count, `Ticket médio ${brl(today.avg_ticket)}`)}
          {glassStat("Lucro bruto hoje", brl(today.gross_profit), `Margem ${pct(today.margin_pct)}`)}
          {month ? glassStat("Faturamento no mês", brl(month.revenue), `Lucro bruto ${brl(month.gross_profit)} (${pct(month.margin_pct)})`)
            : glassStat("Cancelamentos hoje", today.cancelled_count, brl(today.cancelled_value))}
        </div>
      </LeafPanel>

      {can("assessora") && insights && (
        <div className="mt-6 grid gap-6 lg:grid-cols-5">
          <div className="order-2 min-w-0 lg:order-1 lg:col-span-3">
            <Card title={<span className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-brand-700" /> Briefing da Assessora</span>}
              actions={<Link to="/assessora" className="flex min-h-[44px] items-center gap-2 text-xs font-medium text-ink hover:underline">Abrir Assessora <span aria-hidden className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-ink text-white"><ArrowRight className="h-4 w-4" /></span></Link>}>
              {briefing.isLoading ? <Spinner /> : (
                <>
                  <div className={`relative ${briefOpen ? "" : "max-h-48 overflow-hidden lg:max-h-none"}`}>
                    <div className="prose-assessora text-sm leading-relaxed text-slate-700"><ReactMarkdown>{briefing.data?.content ?? ""}</ReactMarkdown></div>
                    {!briefOpen && <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-white to-transparent lg:hidden" />}
                  </div>
                  <button type="button" onClick={() => setBriefOpen(!briefOpen)} aria-expanded={briefOpen}
                    className="press mt-2 min-h-[44px] text-sm font-medium text-brand-700 underline-offset-2 hover:underline lg:hidden">
                    {briefOpen ? "Mostrar menos" : "Ler briefing completo"}
                  </button>
                </>
              )}
              <div className="mt-4 grid grid-cols-3 gap-2 rounded-2xl bg-canvas p-3 text-center">
                <div><div className="font-display text-xl font-bold tabular-nums">{insights.total}</div><div className="text-xs text-slate-600">recomendações abertas</div></div>
                <div><div className="font-display text-xl font-bold tabular-nums text-red-600">{insights.alta}</div><div className="text-xs text-slate-600">urgentes</div></div>
                <div><div className="font-display text-xl font-bold tabular-nums">{brl(insights.impact)}</div><div className="text-xs text-slate-600">valor em jogo</div></div>
              </div>
            </Card>
            {dash.data.last_30 && (
              <Card title="Últimos 30 dias" className="mt-6">
                <RevenueProfitChart data={dash.data.last_30} />
              </Card>
            )}
          </div>
          <div className="order-1 min-w-0 space-y-3 lg:order-2 lg:col-span-2">
            <h2 className="display text-3xl sm:text-4xl">Prioridades agora</h2>
            {insights.top.length === 0 && <p className="text-sm text-slate-600">Nada urgente. Operação sob controle.</p>}
            {insights.top.map((i) => <InsightCard key={i.id} insight={i} compact />)}
          </div>
        </div>
      )}

      {!can("assessora") && (
        <div className="grid gap-3 sm:grid-cols-3">
          {[["/pdv", "Vender"], ["/caixa", "Caixa"], ["/clientes", "Clientes e fiado"]].map(([to, label]) => (
            <Link key={to} to={to} className="group flex min-h-[140px] flex-col justify-between rounded-3xl bg-white p-5 transition hover:bg-brand-50">
              <span className="display text-3xl">{label}</span>
              <span aria-hidden className="inline-flex h-10 w-10 items-center justify-center self-end rounded-full bg-ink text-white transition group-hover:scale-110"><ArrowUpRight className="h-4 w-4" /></span>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
