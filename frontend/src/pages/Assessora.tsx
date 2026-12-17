import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Loader2, MessageSquarePlus, RefreshCw, Send, Sparkles, Trash2, Wrench } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import InsightCard from "../components/InsightCard";
import { Button, Card, Empty, ErrorBox, PageHeader, Spinner, Tabs } from "../components/ui";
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
          <p className="font-medium text-slate-800">Chat da Assessora desativado.</p>
          <p>As recomendações automáticas funcionam sem IA. Para conversar com a Assessora, defina <code className="rounded bg-slate-100 px-1">ANTHROPIC_API_KEY</code> no arquivo <code className="rounded bg-slate-100 px-1">.env</code> e reinicie com <code className="rounded bg-slate-100 px-1">docker compose up -d</code>.</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-4">
      <aside className="space-y-1 lg:col-span-1">
        <Button variant="secondary" className="w-full" onClick={() => { setCid(null); setMsgs([]); }}><MessageSquarePlus className="h-4 w-4" />Nova conversa</Button>
        <div className="max-h-[60vh] space-y-0.5 overflow-y-auto pt-2">
          {convs.data?.map((c) => (
            <div key={c.id} className={`group flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm ${c.id === cid ? "bg-violet-50 text-violet-900" : "hover:bg-slate-100"}`}>
              <button className="min-w-0 flex-1 truncate text-left" onClick={() => load(c.id)}>{c.title}</button>
              <button className="opacity-0 group-hover:opacity-100" onClick={() => remove.mutate(c.id)} aria-label="Apagar conversa"><Trash2 className="h-3.5 w-3.5 text-slate-400" /></button>
            </div>
          ))}
        </div>
      </aside>
      <div className="flex min-h-[60vh] flex-col rounded-xl border border-slate-200 bg-white lg:col-span-3">
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {msgs.length === 0 && (
            <div className="py-6 text-center">
              <Bot className="mx-auto mb-2 h-8 w-8 text-violet-600" />
              <p className="mb-4 text-sm text-slate-600">Pergunte sobre vendas, margens, estoque, fiado ou equipe. A Assessora consulta os dados reais da loja antes de responder.</p>
              <div className="flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => <button key={s} onClick={() => submit(s)} className="rounded-full border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs text-violet-900 hover:bg-violet-100">{s}</button>)}
              </div>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
              <div className={m.role === "user" ? "max-w-[85%] rounded-2xl rounded-br-sm bg-brand-700 px-4 py-2 text-sm text-white" : "max-w-[92%] rounded-2xl rounded-bl-sm bg-slate-50 px-4 py-3 text-sm text-slate-800"}>
                {m.role === "assistant" && !!m.tools?.length && (
                  <div className="mb-2 flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
                    <Wrench className="h-3 w-3" /> consultou: {[...new Set(m.tools)].map((t) => TOOL_LABEL[t] ?? t).join(", ")}
                  </div>
                )}
                {m.role === "assistant" ? <div className="prose-assessora leading-relaxed"><ReactMarkdown>{m.text}</ReactMarkdown></div> : m.text}
              </div>
            </div>
          ))}
          {send.isPending && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Analisando os dados da loja…</div>}
          <ErrorBox error={send.error} />
          <div ref={endRef} />
        </div>
        <form className="flex gap-2 border-t border-slate-100 p-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <input className="input" placeholder="Pergunte à Assessora…" value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} />
          <Button type="submit" disabled={!text.trim()} loading={send.isPending} aria-label="Enviar"><Send className="h-4 w-4" /></Button>
        </form>
      </div>
    </div>
  );
}

const CATS = [["todas", "Todas"], ["estoque", "Estoque"], ["margem", "Margem"], ["fiado", "Fiado"], ["caixa", "Caixa"], ["equipe", "Equipe"], ["vendas", "Vendas"]] as const;

function Recommendations() {
  const qc = useQueryClient();
  const [cat, setCat] = useState<string>("todas");
  const [status, setStatus] = useState("nova");
  const list = useQuery({ queryKey: ["insights", status], queryFn: () => get<Insight[]>(`/advisor/insights?status=${status}`) });
  const refresh = useMutation({ mutationFn: () => post("/advisor/insights/refresh"), onSuccess: () => qc.invalidateQueries({ queryKey: ["insights"] }) });
  const rows = useMemo(() => (list.data ?? []).filter((i) => cat === "todas" || i.category === cat), [list.data, cat]);
  const total = rows.reduce((s, i) => s + Number(i.impact_value), 0);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {CATS.map(([id, label]) => {
          const n = (list.data ?? []).filter((i) => id === "todas" || i.category === id).length;
          return (
            <button key={id} onClick={() => setCat(id)} className={`rounded-full px-3 py-1 text-sm ${cat === id ? "bg-slate-900 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"}`}>
              {label} <span className="opacity-60">{n}</span>
            </button>
          );
        })}
        <select className="input ml-auto w-auto py-1" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação">
          <option value="nova">Abertas</option><option value="aplicada">Aplicadas</option><option value="descartada">Descartadas</option><option value="resolvida">Resolvidas</option>
        </select>
        <Button variant="secondary" onClick={() => refresh.mutate()} loading={refresh.isPending}><RefreshCw className="h-4 w-4" />Reanalisar</Button>
      </div>
      {status === "nova" && rows.length > 0 && <p className="mb-3 text-sm text-slate-600">{rows.length} recomendação(ões), <span className="font-semibold">{brl(total)}</span> em jogo.</p>}
      {list.isLoading ? <Spinner /> : rows.length === 0 ? <Empty>Nenhuma recomendação nesta categoria.</Empty> : (
        <div className="grid gap-3 xl:grid-cols-2">
          {rows.map((i) => status === "nova" ? <InsightCard key={i.id} insight={i} /> : (
            <div key={i.id} className="rounded-xl border border-slate-200 bg-white p-4 text-sm"><div className="font-medium">{i.title}</div><div className="mt-1 text-slate-500">{i.description}</div></div>
          ))}
        </div>
      )}
    </>
  );
}

export default function Assessora() {
  const [tab, setTab] = useState<"recs" | "chat">("recs");
  const qc = useQueryClient();
  const briefing = useQuery({ queryKey: ["briefing"], queryFn: () => get<{ content: string; generated_by: string; created_at: string }>("/advisor/briefing") });
  const regen = useMutation({ mutationFn: () => get("/advisor/briefing?force=true"), onSuccess: () => qc.invalidateQueries({ queryKey: ["briefing"] }) });
  return (
    <>
      <PageHeader title="Assessora" subtitle="O Caixa Certo registra a operação. A Assessora interpreta os dados, identifica oportunidades e recomenda decisões." />
      <Card className="mb-6 border-violet-200 bg-gradient-to-br from-violet-50 to-white"
        title={<span className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-violet-600" /> Briefing do dia</span>}
        actions={<Button variant="ghost" className="py-1 text-xs" onClick={() => regen.mutate()} loading={regen.isPending}><RefreshCw className="h-3.5 w-3.5" />Gerar novamente</Button>}>
        {briefing.isLoading ? <Spinner /> : (
          <>
            <div className="prose-assessora text-sm leading-relaxed text-slate-700"><ReactMarkdown>{briefing.data?.content ?? ""}</ReactMarkdown></div>
            <div className="mt-2 text-[11px] text-slate-400">{briefing.data?.generated_by === "ia" ? "Gerado pela IA a partir dos dados da loja" : "Resumo automático (IA não configurada)"}</div>
          </>
        )}
      </Card>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "recs", label: "Recomendações" }, { id: "chat", label: "Conversar com a Assessora" }]} />
      {tab === "recs" ? <Recommendations /> : <Chat />}
    </>
  );
}
