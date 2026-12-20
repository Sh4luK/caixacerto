import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Download, MessageCircle, Paperclip, RotateCcw, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { api, del, download, get, post, put } from "../lib/api";
import { useAuth } from "../lib/auth";
import { brl, d, dt, whatsappLink } from "../lib/format";
import type { Boleto } from "../lib/types";
import { Badge, Button, Card, Empty, ErrorBox, List, ListItem, Modal, Spinner, Tabs } from "./ui";

function situation(b: Boleto): { label: string; tone: "slate" | "green" | "red" | "amber" } {
  if (b.status === "pago") return { label: "Pago", tone: "green" };
  if (b.status === "cancelado") return { label: "Cancelado", tone: "slate" };
  if (b.overdue) return { label: "Vencido", tone: "red" };
  return { label: "Aberto", tone: "amber" };
}

/** Uma parcela: anexo, linha digitável e baixa. */
function BoletoCard({ b, onChange }: { b: Boleto; onChange?: (b: Boleto) => void }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const [line, setLine] = useState(b.digitable_line ?? "");
  const [copied, setCopied] = useState(false);
  const readOnly = b.status === "cancelado";
  const manager = user?.role === "admin" || user?.role === "gerente";
  const sit = situation(b);

  const done = (nb: Boleto) => {
    onChange?.(nb);
    qc.invalidateQueries({ queryKey: ["boletos"] });
    qc.invalidateQueries({ queryKey: ["sales"] });
    qc.invalidateQueries({ queryKey: ["orders"] });
  };

  const upload = useMutation({
    mutationFn: (f: File) => { const form = new FormData(); form.append("file", f); return api<Boleto>(`/boletos/${b.id}/file`, { method: "POST", form }); },
    onSuccess: done,
  });
  const remove = useMutation({ mutationFn: () => del<Boleto>(`/boletos/${b.id}/file`), onSuccess: done });
  const saveLine = useMutation({ mutationFn: () => put<Boleto>(`/boletos/${b.id}`, { digitable_line: line.trim() || null }), onSuccess: (nb) => { setLine(nb.digitable_line ?? ""); done(nb); } });
  const setPaid = useMutation({ mutationFn: (paid: boolean) => post<Boleto>(`/boletos/${b.id}/status`, { paid }), onSuccess: done });
  const dl = useMutation({ mutationFn: () => download(`/boletos/${b.id}/file`, b.file_name ?? `boleto-${b.installment}`) });

  const busy = upload.isPending || remove.isPending || saveLine.isPending || setPaid.isPending;
  const error = upload.error ?? remove.error ?? saveLine.error ?? setPaid.error ?? dl.error;
  const lineChanged = line.trim() !== (b.digitable_line ?? "");

  const copy = async () => {
    try { await navigator.clipboard.writeText(b.digitable_line ?? line); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* sem permissão */ }
  };

  return (
    <div className="rounded-3xl bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold">Parcela {b.installment}/{b.installments}</div>
          <div className="text-xs text-slate-500">Vence em {d(b.due_date)}{b.status === "pago" && b.paid_at && ` · pago em ${dt(b.paid_at)}`}</div>
        </div>
        <div className="shrink-0 text-right">
          <div className="font-semibold tabular-nums">{brl(b.amount)}</div>
          <Badge tone={sit.tone}>{sit.label}</Badge>
        </div>
      </div>

      <input ref={fileRef} type="file" hidden accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload.mutate(f); }} />

      <div className="mt-3">
        {b.file_name ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="md" onClick={() => dl.mutate()} loading={dl.isPending} className="min-w-0 max-w-full"><Download className="h-4 w-4 shrink-0" /><span className="truncate">{b.file_name}</span></Button>
            {!readOnly && <>
              <Button variant="ghost" onClick={() => fileRef.current?.click()} loading={upload.isPending} disabled={busy}><Paperclip className="h-4 w-4" />Trocar</Button>
              <Button variant="ghost" loading={remove.isPending} disabled={busy}
                onClick={() => { if (confirm("Remover o arquivo anexado deste boleto?")) remove.mutate(); }}><Trash2 className="h-4 w-4" />Remover</Button>
            </>}
          </div>
        ) : readOnly ? (
          <div className="text-sm text-slate-500">Sem arquivo anexado.</div>
        ) : (
          <Button variant="primary" className="w-full" onClick={() => fileRef.current?.click()} loading={upload.isPending} disabled={busy}><Paperclip className="h-4 w-4" />Anexar boleto</Button>
        )}
        {!b.file_name && !readOnly && <div className="mt-1 text-xs text-slate-500">Anexe o boleto emitido no banco (PDF, PNG ou JPG, até 5 MB).</div>}
      </div>

      {readOnly ? (
        b.digitable_line && <div className="mt-3 break-all text-xs tabular-nums text-slate-600">{b.digitable_line}</div>
      ) : (
        <div className="mt-3">
          <div className="flex gap-2">
            <input className="input min-w-0 rounded-full text-sm" inputMode="numeric" placeholder="Linha digitável (cole aqui)" aria-label="Linha digitável"
              value={line} onChange={(e) => setLine(e.target.value)} />
            {lineChanged && <Button variant="secondary" className="shrink-0" onClick={() => saveLine.mutate()} loading={saveLine.isPending}>Salvar</Button>}
            {!lineChanged && !!b.digitable_line && (
              <Button variant="secondary" className="shrink-0" onClick={copy} aria-label="Copiar linha digitável">{copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{copied ? "Copiado" : "Copiar"}</Button>
            )}
          </div>
        </div>
      )}

      {manager && !readOnly && (
        <div className="mt-3">
          {b.status === "aberto"
            ? <Button variant="light" className="w-full border border-ink/15" onClick={() => setPaid.mutate(true)} loading={setPaid.isPending} disabled={busy}><Check className="h-4 w-4" />Marcar como pago</Button>
            : <Button variant="ghost" className="w-full" onClick={() => setPaid.mutate(false)} loading={setPaid.isPending} disabled={busy}><RotateCcw className="h-4 w-4" />Reabrir parcela</Button>}
        </div>
      )}
      <div className="mt-2"><ErrorBox error={error} /></div>
    </div>
  );
}

/** Parcelas de uma venda: anexar arquivo, linha digitável, baixa. */
export function BoletoList({ boletos, onChange }: { boletos: Boleto[]; onChange?: (b: Boleto) => void }) {
  if (!boletos.length) return null;
  const sorted = [...boletos].sort((a, b) => a.installment - b.installment);
  const missing = sorted.filter((b) => b.status !== "cancelado" && !b.file_name).length;
  return (
    <section className="mt-4" aria-label="Boletos">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="font-display text-base font-semibold">Boletos</h4>
        {missing > 0 && <Badge tone="amber">{missing} sem anexo</Badge>}
      </div>
      <div className="space-y-2.5">{sorted.map((b) => <BoletoCard key={b.id} b={b} onChange={onChange} />)}</div>
    </section>
  );
}

type Filter = "aberto" | "vencido" | "pago" | "todos";

/** Aba com todos os boletos da unidade. */
export function BoletosTab() {
  const [filter, setFilter] = useState<Filter>("aberto");
  const [sel, setSel] = useState<Boleto | null>(null);
  const list = useQuery({ queryKey: ["boletos"], queryFn: () => get<Boleto[]>("/boletos") });

  const all = list.data ?? [];
  const rows = all
    .filter((b) => filter === "todos" ? true : filter === "aberto" ? b.status === "aberto" : filter === "vencido" ? b.status === "aberto" && b.overdue : b.status === "pago")
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  const total = rows.reduce((s, b) => s + Number(b.amount), 0);
  // mantém o modal em dia com a lista recarregada
  const current = sel ? all.find((b) => b.id === sel.id) ?? sel : null;

  const charge = (b: Boleto) => {
    const text = `Olá${b.customer_name ? `, ${b.customer_name}` : ""}! Passando para lembrar do boleto da parcela ${b.installment}/${b.installments} (venda #${b.sale_number}), no valor de ${brl(b.amount)}, com vencimento em ${d(b.due_date)}.`
      + (b.digitable_line ? ` Linha digitável: ${b.digitable_line}` : "");
    return whatsappLink(b.customer_phone, text);
  };

  return (
    <>
      <Tabs<Filter> value={filter} onChange={setFilter} tabs={[
        { id: "aberto", label: "Em aberto" }, { id: "vencido", label: "Vencidos" }, { id: "pago", label: "Pagos" }, { id: "todos", label: "Todos" },
      ]} />
      <ErrorBox error={list.error} />
      {list.isLoading ? <Spinner /> : list.error ? null : rows.length === 0 ? (
        <Card><Empty>Nenhum boleto neste filtro.</Empty></Card>
      ) : (
        <>
          <div className="mb-3 rounded-full bg-ink px-5 py-3 text-center text-sm text-white">{rows.length} {rows.length === 1 ? "parcela" : "parcelas"} · <span className="font-semibold">{brl(total)}</span></div>
          <List>
            {rows.map((b) => {
              const sit = situation(b);
              return (
                <ListItem key={b.id} onClick={() => setSel(b)}
                  title={b.customer_name ?? "Cliente"}
                  subtitle={`Vence ${d(b.due_date)} · ${b.installment}/${b.installments} · venda #${b.sale_number}`}
                  meta={<><Badge tone={sit.tone}>{sit.label}</Badge>{b.status !== "cancelado" && !b.file_name && <Badge tone="amber">falta anexar</Badge>}</>}
                  right={<div className="font-semibold tabular-nums">{brl(b.amount)}</div>}
                  actions={b.customer_phone && b.status === "aberto" ? (
                    <a href={charge(b)} target="_blank" rel="noreferrer" className="press inline-flex min-h-[44px] items-center gap-2 rounded-full border border-ink/20 px-5 text-sm font-medium"><MessageCircle className="h-4 w-4" />Cobrar no WhatsApp</a>
                  ) : undefined} />
              );
            })}
          </List>
        </>
      )}
      <Modal open={!!current} onClose={() => setSel(null)} title={current ? `Venda #${current.sale_number} · ${current.customer_name ?? "Cliente"}` : "Boleto"}>
        {current && <BoletoList boletos={[current]} onChange={(nb) => setSel(nb)} />}
      </Modal>
    </>
  );
}
