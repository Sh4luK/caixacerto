import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Loader2, MessageSquarePlus, RefreshCw, Send, Sparkles, Trash2, Wrench } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import BriefingCard from "../components/BriefingCard";
import InsightCard from "../components/InsightCard";
import { Button, Card, Empty, ErrorBox, PageHeader, Spinner, Tabs, severityLabel } from "../components/ui";
import { del, get, post } from "../lib/api";
import { brl } from "../lib/format";
import type { Insight } from "../lib/types";

type Msg = { role: "user" | "assistant"; text: string; tools?: string[] };

const SUGGESTIONS = [
  "Quais 3 decisões dariam mais lucro esta semana?",
  "Por que o faturamento mudou em relação à semana passada?",
  "Quais produtos devo reajustar o preço e para quanto?",
  "Quanto tenho a receber de fiado e quem devo cobrar primeiro?",
  "Como está o desempenho de cada operador de caixa?",
];

const TOOL_LABEL: Record<string, string> = {
  consultar_indicadores: "indicadores", listar_recomendacoes: "recomendações", buscar_produtos: "produtos",
  vendas_do_produto: "vendas do produto", alertas_de_estoque: "estoque", fiado_em_aberto: "fiado",
  fechamentos_de_caixa: "caixa", simular_preco: "simulação de preço",
};

function Chat() {
  const status = useQuery({ queryKey: ["advisor-status"], queryFn: () => get<{ ai_enabled: boolean; model: string | null }>("/advisor/status") });
  const convs = useQuery({ queryKey: ["conversations"], queryFn: () => get<{ id: string; title: string }[]>("/advisor/conversations") });
  const qc = useQueryClient();
  const [cid, setCid] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs]);

  const load = async (id: string) => {
    const c = await get<{ messages: Msg[] }>(`/advisor/conversations/${id}`);
    setCid(id);
    setMsgs(c.messages);
  };
  const send = useMutation({
    mutationFn: (message: string) => post<{ conversation_id: string; messages: Msg[] }>("/advisor/chat", { message, conversation_id: cid }),
    onMutate: (m) => setMsgs((x) => [...x, { role: "user", text: m }]),
    onSuccess: (r) => { setCid(r.conversation_id); setMsgs(r.messages); qc.invalidateQueries({ queryKey: ["conversations"] }); },
    onError: () => setMsgs((x) => x.slice(0, -1)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/advisor/conversations/${id}`),
    onSuccess: (_, id) => { if (id === cid) { setCid(null); setMsgs([]); } qc.invalidateQueries({ queryKey: ["conversations"] }); },
  });
  const submit = (m = text) => {
    if (!m.trim() || send.isPending) return;
    setText("");
    send.mutate(m.trim());
  };

  if (status.data && !status.data.ai_enabled) {
    return (
      <Card>
        <div className="space-y-2 text-sm text-slate-600">
          <p className="font-medium text-slate-800">Chat da AssessorIA desativado.</p>
          <p>As recomendações automáticas funcionam sem IA. Para conversar com a AssessorIA, defina <code className="rounded-full bg-slate-100 px-2">ANTHROPIC_API_KEY</code> no arquivo <code className="rounded-full bg-slate-100 px-2">.env</code> e reinicie com <code className="rounded-full bg-slate-100 px-2">docker compose up -d</code>.</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-4">
      {/* Celular: conversas em uma fileira de chips rolável */}
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 lg:hidden">
        <button className="chip press min-h-[44px] shrink-0 !border-ink/40" onClick={() => { setCid(null); setMsgs([]); }}><MessageSquarePlus className="h-4 w-4" />Nova conversa</button>
        {convs.data?.map((c) => (
          <div key={c.id} className={`flex shrink-0 items-center rounded-full border text-sm ${c.id === cid ? "border-ink bg-ink text-white" : "border-ink/20 bg-white"}`}>
            <button className="min-h-[44px] max-w-[11rem] truncate pl-4 pr-2 text-left" onClick={() => load(c.id)}>{c.title}</button>
            <button className="flex min-h-[44px] min-w-[44px] items-center justify-center opacity-70" onClick={() => remove.mutate(c.id)} aria-label="Apagar conversa"><Trash2 className="h-3.5 w-3.5" /></button>
          </div>
        ))}
      </div>
      <aside className="hidden space-y-1 lg:col-span-1 lg:block">
        <Button variant="secondary" className="w-full" onClick={() => { setCid(null); setMsgs([]); }}><MessageSquarePlus className="h-4 w-4" />Nova conversa</Button>
        <div className="max-h-[60vh] space-y-0.5 overflow-y-auto pt-2">
          {convs.data?.map((c) => (
            <div key={c.id} className={`group flex items-center gap-1 rounded-full px-4 py-2 text-sm ${c.id === cid ? "bg-ink text-white" : "hover:bg-white"}`}>
              <button className="min-w-0 flex-1 truncate text-left" onClick={() => load(c.id)}>{c.title}</button>
              <button className="opacity-60 hover:opacity-100 sm:opacity-0 sm:group-hover:opacity-100" onClick={() => remove.mutate(c.id)} aria-label="Apagar conversa"><Trash2 className="h-3.5 w-3.5 opacity-70" /></button>
            </div>
          ))}
        </div>
      </aside>
      <div className="flex min-h-[50vh] min-w-0 flex-col lg:col-span-3 lg:min-h-[60vh]">
        {status.data?.model === "fake" && (
          <p className="mb-3 rounded-2xl bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
            <strong>Modo de teste:</strong> respostas simuladas a partir dos dados da loja, sem IA e sem custo.
          </p>
        )}
        <div className="flex-1 space-y-4 overflow-y-auto">
          {msgs.length === 0 && (
            <div className="rounded-3xl bg-white p-5 text-center">
              <Bot className="mx-auto mb-2 h-8 w-8 text-brand-700" />
              <p className="mx-auto mb-4 max-w-md text-sm text-slate-600">Pergunte sobre vendas, margens, estoque, fiado ou equipe. A AssessorIA consulta os dados reais da loja antes de responder.</p>
              <div className="flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => <button key={s} onClick={() => submit(s)} className="chip press min-h-[44px] !whitespace-normal text-left">{s}</button>)}
              </div>
            </div>
          )}
          {msgs.map((m, i) => m.role === "user" ? (
            <div key={i} className="flex justify-end">
              <div className="max-w-[85%] rounded-3xl rounded-br-md bg-ink px-4 py-2.5 text-sm text-white">{m.text}</div>
            </div>
          ) : (
            <article key={i} className="w-full rounded-3xl bg-white p-4 sm:p-5">
              <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-500">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-100 text-brand-800"><Sparkles className="h-3.5 w-3.5" /></span>
                AssessorIA
              </div>
              <div className="prose-assessora"><ReactMarkdown remarkPlugins={[remarkGfm]}>{m.text}</ReactMarkdown></div>
              {!!m.tools?.length && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-ink/5 pt-3">
                  <Wrench className="h-3 w-3 text-slate-500" aria-label="Consultou" />
                  {[...new Set(m.tools)].map((t) => <span key={t} className="rounded-full bg-ink/5 px-2 py-0.5 text-[11px] text-slate-600">{TOOL_LABEL[t] ?? t}</span>)}
                </div>
              )}
            </article>
          ))}
          {send.isPending && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Analisando os dados da loja…</div>}
          <ErrorBox error={send.error} />
          <div ref={endRef} className="h-24 scroll-mb-24 lg:hidden" />
        </div>
        {/* Celular: barra fixa acima da barra de abas; desktop: linha normal no card */}
        <form className="above-tabbar fixed inset-x-3 z-30 lg:static lg:inset-auto lg:z-auto lg:border-t lg:border-slate-100 lg:p-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <div className="lg flex items-center gap-2 rounded-full p-1.5 lg:bg-none lg:p-0 lg:shadow-none lg:backdrop-blur-none lg:before:hidden">
            <input className="input min-w-0 flex-1 !rounded-full !border-transparent !bg-transparent !px-4 !py-3 lg:!border-ink/10 lg:!bg-white lg:!px-5" placeholder="Pergunte à AssessorIA…" value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} enterKeyHint="send" autoComplete="off" />
            <Button type="submit" disabled={!text.trim()} loading={send.isPending} aria-label="Enviar" className="!h-12 !w-12 shrink-0 !p-0"><Send className="h-4 w-4" /></Button>
          </div>
        </form>
      </div>
    </div>
  );
}

type Sev = keyof typeof severityLabel;
const SEVERITIES: Sev[] = ["alta", "media", "baixa"];
const SEV_DOT: Record<Sev, string> = { alta: "bg-red-600", media: "bg-amber-500", baixa: "bg-sky-500" };
const SEV_PLURAL: Record<Sev, string> = { alta: "urgentes", media: "importantes", baixa: "oportunidades" };

const CATS = [["todas", "Todas"], ["estoque", "Estoque"], ["margem", "Margem"], ["fiado", "Fiado"], ["caixa", "Caixa"], ["equipe", "Equipe"], ["vendas", "Vendas"]] as const;

function Recommendations() {
  const qc = useQueryClient();
  const [cat, setCat] = useState<string>("todas");
  const [status, setStatus] = useState("nova");
  const list = useQuery({ queryKey: ["insights", status], queryFn: () => get<Insight[]>(`/advisor/insights?status=${status}`) });
  const refresh = useMutation({ mutationFn: () => post("/advisor/insights/refresh"), onSuccess: () => qc.invalidateQueries({ queryKey: ["insights"] }) });
  const rows = useMemo(() => (list.data ?? []).filter((i) => cat === "todas" || i.category === cat), [list.data, cat]);
  const total = rows.reduce((s, i) => s + Number(i.impact_value), 0);
  const groups = useMemo(() => {
    const g: Record<Sev, Insight[]> = { alta: [], media: [], baixa: [] };
    rows.forEach((i) => (g[i.severity] ?? g.baixa).push(i));
    return g;
  }, [rows]);
  const counts = { alta: groups.alta.length, media: groups.media.length, baixa: groups.baixa.length };

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0">
          {CATS.map(([id, label]) => {
            const n = (list.data ?? []).filter((i) => id === "todas" || i.category === id).length;
            return (
              <button key={id} onClick={() => setCat(id)} className={`chip min-h-[44px] shrink-0 ${cat === id ? "chip-active" : ""}`}>
                {label} <span className="opacity-60">{n}</span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 lg:ml-auto">
          <select className="input min-h-[44px] min-w-0 flex-1 !rounded-full !px-4 !py-2 lg:w-auto lg:flex-none" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação">
            <option value="nova">Abertas</option><option value="aplicada">Aplicadas</option><option value="descartada">Descartadas</option><option value="resolvida">Resolvidas</option>
          </select>
          <Button variant="secondary" onClick={() => refresh.mutate()} loading={refresh.isPending}><RefreshCw className="h-4 w-4" />Reanalisar</Button>
        </div>
      </div>
      {rows.length > 0 && (
        <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-slate-700">
          {SEVERITIES.map((s) => counts[s] > 0 && (
            <span key={s} className="inline-flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${SEV_DOT[s]}`} aria-hidden />
              <span className="font-semibold tabular-nums">{counts[s]}</span> {SEV_PLURAL[s]}
            </span>
          ))}
          {status === "nova" && <span className="text-slate-600 sm:ml-auto"><span className="font-semibold tabular-nums text-ink">{brl(total)}</span> em jogo</span>}
        </div>
      )}
      {list.isLoading ? <Spinner /> : rows.length === 0 ? <Empty>Nenhuma recomendação nesta categoria.</Empty> : (
        <div className="space-y-7">
          {SEVERITIES.map((s) => groups[s].length > 0 && (
            <section key={s} aria-label={severityLabel[s]}>
              <h2 className="mb-3 flex items-center gap-2 px-1 text-xs font-semibold uppercase tracking-[0.08em] text-slate-600">
                <span className={`h-2 w-2 rounded-full ${SEV_DOT[s]}`} aria-hidden />
                {severityLabel[s]} <span className="font-medium text-slate-500">{groups[s].length}</span>
              </h2>
              <div className="grid gap-4 xl:grid-cols-2">
                {groups[s].map((i) => status === "nova" ? <InsightCard key={i.id} insight={i} /> : (
                  <div key={i.id} className="rounded-3xl bg-white p-5 text-sm"><div className="font-display text-base font-semibold">{i.title}</div><div className="mt-1 text-slate-500">{i.description}</div></div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </>
  );
}

export default function Assessora() {
  const [tab, setTab] = useState<"recs" | "chat">("recs");
  return (
    <>
      <PageHeader title="AssessorIA" subtitle="Interpreta os dados da loja e recomenda decisões." />
      <div className="mb-6"><BriefingCard variant="full" /></div>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "recs", label: "Recomendações" }, { id: "chat", label: "Conversar" }]} />
      {tab === "recs" ? <Recommendations /> : <Chat />}
    </>
  );
}
