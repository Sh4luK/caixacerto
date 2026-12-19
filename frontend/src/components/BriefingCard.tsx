// <BriefingCard variant="dashboard" | "full" />
// Busca sozinho GET /advisor/briefing (queryKey ["briefing"]) e mostra, em blocos escaneáveis:
// diagnóstico (markdown curto), números de ontem/7 dias e resumo das recomendações.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, RefreshCw, Sparkles } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link } from "react-router-dom";
import clsx from "clsx";
import { get } from "../lib/api";
import { brl, pct } from "../lib/format";
import { Button, Card, Spinner } from "./ui";

export interface BriefingSummaryKpis { revenue: number | string; sales_count: number; gross_profit: number | string; margin_pct: number | string | null; avg_ticket: number | string }
export interface BriefingData {
  day: string; content: string; generated_by: "ia" | "regras" | "simulado"; created_at: string;
  summary: { yesterday: BriefingSummaryKpis; last_7: BriefingSummaryKpis; prev_7: BriefingSummaryKpis; insights: { total: number; alta: number; impact: number | string } };
}

function Tile({ label, value, line, pill, dark }: { label: string; value: string; line: string; pill?: React.ReactNode; dark: boolean }) {
  return (
    <div className={clsx("min-w-0 rounded-2xl p-3.5", dark ? "bg-white/10" : "bg-canvas")}>
      <div className={clsx("text-xs font-medium", dark ? "text-white/75" : "text-slate-600")}>{label}</div>
      <div className={clsx("mt-1 font-display text-lg font-bold tabular-nums tracking-tight min-[400px]:text-xl", dark ? "text-white" : "text-ink")}>{value}</div>
      {pill && <div className="mt-1.5">{pill}</div>}
      <div className={clsx("mt-1 text-xs", dark ? "text-white/70" : "text-slate-600")}>{line}</div>
    </div>
  );
}

export default function BriefingCard({ variant = "dashboard" }: { variant?: "dashboard" | "full" }) {
  const full = variant === "full";
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["briefing"], queryFn: () => get<BriefingData>("/advisor/briefing"), staleTime: 5 * 60_000 });
  const regen = useMutation({ mutationFn: () => get("/advisor/briefing?force=true"), onSuccess: () => qc.invalidateQueries({ queryKey: ["briefing"] }) });

  const title = (
    <span className="flex items-center gap-2"><Sparkles className={clsx("h-4 w-4", full ? "text-brand-200" : "text-brand-700")} />{full ? "Briefing do dia" : "Briefing da AssessorIA"}</span>
  );
  const actions = full ? (
    <Button variant="light" size="sm" className="min-h-[44px]" onClick={() => regen.mutate()} loading={regen.isPending}>
      <RefreshCw className="h-3.5 w-3.5" />Gerar novamente
    </Button>
  ) : undefined;

  const d = q.data;
  const y = d?.summary?.yesterday, l7 = d?.summary?.last_7, p7 = d?.summary?.prev_7, ins = d?.summary?.insights;
  const prevRev = Number(p7?.revenue ?? 0), curRev = Number(l7?.revenue ?? 0);
  const delta = prevRev ? ((curRev - prevRev) / prevRev) * 100 : null;
  const up = (delta ?? 0) >= 0;
  const deltaPill = delta === null ? null : (
    <span className={clsx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums", up ? "bg-brand-100 text-brand-800" : "bg-red-100 text-red-800")}>
      <span aria-hidden>{up ? "▲" : "▼"}</span>{Math.abs(delta).toFixed(1).replace(".", ",")}% <span className="font-normal">vs. 7 dias antes</span>
    </span>
  );

  return (
    <Card tone={full ? "dark" : "light"} title={title} actions={actions} className={full ? "text-white" : undefined}>
      {q.isLoading ? <Spinner /> : !d ? (
        <p className={clsx("text-sm", full ? "text-white/80" : "text-slate-600")}>Briefing indisponível no momento.</p>
      ) : (
        <div className={clsx("space-y-4", full && "sm:space-y-5")}>
          <div>
            <div className={clsx("prose-assessora", full && "prose-on-dark")}><ReactMarkdown remarkPlugins={[remarkGfm]}>{d.content}</ReactMarkdown></div>
            <span className={clsx("mt-3 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium",
              full ? "bg-white/10 text-white/80" : "bg-ink/5 text-slate-600")}>
              {d.generated_by === "ia" ? "IA" : d.generated_by === "simulado" ? "Simulado" : "Automático"}
            </span>
          </div>

          {y && l7 && (
            <div className="grid grid-cols-2 gap-2.5">
              <Tile dark={full} label="Ontem" value={brl(y.revenue)} line={`${y.sales_count} vendas · margem ${pct(y.margin_pct)}`} />
              <Tile dark={full} label="7 dias" value={brl(l7.revenue)} pill={deltaPill} line={`Ticket médio ${brl(l7.avg_ticket)}`} />
            </div>
          )}

          {ins && (
            <div className={clsx("flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t pt-3", full ? "border-white/15" : "border-ink/10")}>
              <p className={clsx("text-sm", full ? "text-white/90" : "text-slate-700")}>
                <strong className={clsx("font-semibold tabular-nums", full ? "text-red-200" : "text-red-700")}>{ins.alta} urgentes</strong>
                {" · "}{ins.total} abertas{" · "}
                <strong className={clsx("font-semibold tabular-nums", full ? "text-white" : "text-ink")}>{brl(ins.impact)}</strong> em jogo
              </p>
              {!full && (
                <Link to="/assessora" className="flex min-h-[44px] items-center gap-2 text-sm font-medium text-ink hover:underline">
                  Abrir AssessorIA
                  <span aria-hidden className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-ink text-white"><ArrowRight className="h-4 w-4" /></span>
                </Link>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
