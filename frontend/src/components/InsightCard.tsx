import { useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { AlertTriangle, Check, ChevronDown, ChevronUp, Lightbulb, X } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { post } from "../lib/api";
import { brl, whatsappLink } from "../lib/format";
import type { Insight } from "../lib/types";
import { Badge, Button, RoundButton, severityLabel, severityTone } from "./ui";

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
  const Icon = insight.severity === "alta" ? AlertTriangle : Lightbulb;

  return (
    <article className={clsx("rounded-3xl bg-white p-4 sm:p-5", insight.severity === "alta" && "ring-1 ring-red-200")}>
      <div className="flex items-start gap-3">
        <Icon className={clsx("mt-0.5 h-5 w-5 shrink-0", insight.severity === "alta" ? "text-red-600" : insight.severity === "media" ? "text-amber-600" : "text-sky-600")} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <Badge tone={severityTone[insight.severity]}>{severityLabel[insight.severity]}</Badge>
            <Badge>{CATEGORY_LABEL[insight.category] ?? insight.category}</Badge>
          </div>
          <h3 className="font-display text-lg font-semibold leading-tight tracking-tight text-ink">{insight.title}</h3>
          {Number(insight.impact_value) > 0 && (
            <div className="mt-0.5 text-sm text-slate-600">
              <span className="font-semibold tabular-nums text-slate-900">{brl(insight.impact_value)}</span> {insight.impact_label}
            </div>
          )}
          {(!compact || open) && <p className="mt-2 text-sm leading-relaxed text-slate-600">{insight.description}</p>}
          {open && a?.type === "create_purchase" && (
            <table className="mt-2 w-full text-xs">
              <thead><tr className="text-slate-500"><th className="text-left">Produto</th><th className="text-right">Qtd</th><th className="text-right">Custo</th></tr></thead>
              <tbody>
                {(insight.evidence?.itens ?? []).map((i: any) => (
                  <tr key={i.product_id}><td>{i.name}{i.rupture && <span className="ml-1 text-red-600">(zerado)</span>}</td><td className="text-right">{i.quantity}</td><td className="text-right">{brl(Number(i.quantity) * Number(i.unit_cost))}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {open && insight.evidence && a?.type !== "create_purchase" && (
            <pre className="mt-2 overflow-x-auto rounded-2xl bg-slate-50 p-3 text-[11px] text-slate-600">{JSON.stringify(insight.evidence, null, 1)}</pre>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {a && ACTION_LABEL[a.type] && (
              <Button onClick={() => apply.mutate()} loading={apply.isPending} size="sm" className="min-h-[44px] w-full px-4 sm:w-auto">
                <Check className="h-4 w-4" />{ACTION_LABEL[a.type]}
              </Button>
            )}
            {!a && <Button variant="secondary" size="sm" className="min-h-[44px] w-full px-4 sm:w-auto" onClick={() => dismiss.mutate(true)} loading={dismiss.isPending}>Marcar como resolvida</Button>}
            <Button variant="ghost" size="sm" className="min-h-[44px] px-4" onClick={() => dismiss.mutate(false)} title="Descartar por 7 dias"><X className="h-4 w-4" />Descartar</Button>
            <span className="ml-auto flex items-center gap-2 text-xs font-medium text-slate-600">
              {open ? "Menos" : "Detalhes"}
              <RoundButton tone="outline" className="!h-11 !w-11" label={open ? "Menos detalhes" : "Mais detalhes"} aria-expanded={open} onClick={() => setOpen(!open)}
                icon={open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />} />
            </span>
          </div>
          {actionDetail(a) && <div className="mt-1 text-xs text-slate-500">{actionDetail(a)}</div>}
          {msg && <div className="mt-2 text-xs text-slate-600">{msg}</div>}
        </div>
      </div>
    </article>
  );
}
