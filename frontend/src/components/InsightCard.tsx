import { useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Check, ChevronDown, X } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { post } from "../lib/api";
import { brl, whatsappLink } from "../lib/format";
import type { Insight } from "../lib/types";
import Evidence from "./Evidence";
import { Button, severityLabel } from "./ui";

const ACTION_LABEL: Record<string, string> = {
  create_purchase: "Gerar pedido de compra",
  set_price: "Aplicar novo preço",
  set_promo: "Criar promoção",
  set_min_stock: "Definir estoques mínimos",
  register_loss: "Registrar perda",
  charge_customer: "Cobrar no WhatsApp",
};

const CATEGORY_LABEL: Record<string, string> = {
  estoque: "Estoque", margem: "Margem", fiado: "Fiado", caixa: "Caixa", equipe: "Equipe", vendas: "Vendas",
};

function actionDetail(a: Record<string, any> | null): string | null {
  if (!a) return null;
  switch (a.type) {
    case "set_price": return `Novo preço: ${brl(a.price)}`;
    case "set_promo": return `Promoção: ${brl(a.promo_price)} ${a.until ? `até ${a.until.split("-").reverse().join("/")}` : `por ${a.days} dias`}`;
    case "create_purchase": return `${a.items.length} item(ns) no pedido`;
    case "register_loss": return `Baixa de ${a.quantity} unidade(s)`;
    default: return null;
  }
}

export default function InsightCard({ insight, compact }: { insight: Insight; compact?: boolean }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const done = () => {
    qc.invalidateQueries({ queryKey: ["insights"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
    qc.invalidateQueries({ queryKey: ["products"] });
    qc.invalidateQueries({ queryKey: ["purchases"] });
  };
  const apply = useMutation({
    mutationFn: () => post<any>(`/advisor/insights/${insight.id}/apply`),
    onSuccess: (r) => {
      if (r.type === "charge_customer") {
        const text = `Olá, ${r.name}! Aqui é do mercado. Consta em aberto o valor de ${brl(r.amount)} no seu fiado. Podemos combinar o pagamento? Aceitamos Pix.`;
        window.open(whatsappLink(r.phone, text), "_blank", "noopener");
      }
      if (r.type === "create_purchase") navigate("/compras");
      setMsg("Aplicado.");
      done();
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const dismiss = useMutation({
    mutationFn: (resolved: boolean) => post(`/advisor/insights/${insight.id}/dismiss?resolved=${resolved}`),
    onSuccess: done,
    onError: (e: Error) => setMsg(e.message),
  });
  const a = insight.action;
  const isPurchase = a?.type === "create_purchase";
  const detail = actionDetail(a);
  const hasImpact = Number(insight.impact_value) > 0;
  const dot = insight.severity === "alta" ? "bg-red-600" : insight.severity === "media" ? "bg-amber-500" : "bg-sky-500";
  const items: any[] = isPurchase ? (insight.evidence?.itens ?? []) : [];
  const showDesc = !compact || open;

  return (
    <article className="rounded-3xl bg-white p-4 sm:p-5">
      <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
        <span className={clsx("h-2 w-2 shrink-0 rounded-full", dot)} aria-hidden />
        <span>{severityLabel[insight.severity]}</span>
        <span aria-hidden>·</span>
        <span className="truncate">{CATEGORY_LABEL[insight.category] ?? insight.category}</span>
      </div>

      <div className={clsx("mt-1.5 flex flex-col gap-1", !compact && "sm:flex-row sm:items-start sm:justify-between sm:gap-6")}>
        <h3 className="min-w-0 font-display text-lg font-semibold leading-tight tracking-tight text-ink">{insight.title}</h3>
        {hasImpact && (
          <div className={clsx("shrink-0", !compact && "sm:text-right")}>
            <span className="font-display text-xl font-bold tabular-nums tracking-tight text-ink">{brl(insight.impact_value)}</span>
            {insight.impact_label && <span className="ml-1.5 text-xs text-slate-500">{insight.impact_label}</span>}
          </div>
        )}
      </div>

      {showDesc && <p className="mt-2 text-sm leading-relaxed text-slate-600">{insight.description}</p>}

      <div className="mt-3 flex items-center gap-1">
        {a && ACTION_LABEL[a.type] && (
          <Button onClick={() => apply.mutate()} loading={apply.isPending} className="min-w-0 flex-1 px-4 sm:flex-none">
            <Check className="h-4 w-4 shrink-0" /><span className="truncate">{ACTION_LABEL[a.type]}</span>
          </Button>
        )}
        {!a && (
          <Button variant="secondary" className="min-w-0 flex-1 px-4 sm:flex-none" onClick={() => dismiss.mutate(true)} loading={dismiss.isPending}>
            <span className="truncate">Marcar como resolvida</span>
          </Button>
        )}
        <button type="button" onClick={() => dismiss.mutate(false)} disabled={dismiss.isPending} aria-label="Descartar por 7 dias" title="Descartar por 7 dias"
          className="press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-ink/5 hover:text-ink disabled:opacity-50">
          <X className="h-5 w-5" />
        </button>
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
          className="press ml-auto inline-flex h-11 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-medium text-slate-600 transition hover:bg-ink/5 hover:text-ink sm:ml-1">
          {open ? "Menos" : "Detalhes"}
          <ChevronDown className={clsx("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden />
        </button>
      </div>

      {msg && (
        <div role="status" className={clsx("mt-2 flex items-center gap-1.5 text-xs font-medium", apply.isError || dismiss.isError ? "text-red-700" : "text-brand-700")}>
          {!(apply.isError || dismiss.isError) && <Check className="h-3.5 w-3.5" aria-hidden />}{msg.replace(/\.$/, "")}
        </div>
      )}

      {open && (
        <div className="mt-3 space-y-3 border-t border-slate-100 pt-3">
          {isPurchase && items.length > 0 ? (
            <div className="overflow-hidden rounded-2xl border border-slate-100">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-500">
                    <th scope="col" className="px-3 py-2 text-left font-medium">Produto</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Qtd</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Custo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((i: any) => (
                    <tr key={i.product_id}>
                      <td className="px-3 py-2 font-medium text-ink">
                        {i.name}
                        {i.rupture && <span className="ml-1.5 rounded-full bg-red-50 px-1.5 py-0.5 text-[10px] font-medium text-red-700">zerado</span>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-700">{i.quantity}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-700">{brl(Number(i.quantity) * Number(i.unit_cost))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Evidence evidence={insight.evidence} kind={insight.kind} />
          )}
          {detail && (
            <div className="text-sm text-slate-600">
              <span className="font-medium text-ink">O que acontece ao aplicar:</span> {detail}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
