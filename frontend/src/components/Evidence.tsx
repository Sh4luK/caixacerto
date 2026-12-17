import clsx from "clsx";
import type { ReactNode } from "react";
import { brl, d, num } from "../lib/format";

const LABEL: Record<string, string> = {
  dias: "Dias em atraso", saldo: "Saldo em aberto", limite: "Limite", custo: "Custo", preco: "Preço de venda",
  venda_dia: "Vendas por dia", validade: "Validade", estoque: "Estoque", margem_categoria: "Margem da categoria",
  ultima_venda: "Última venda", vendas: "Vendas", cancelamentos: "Cancelamentos", name: "Produto", daily: "Venda/dia",
  stock: "Estoque", quantity: "Qtd. sugerida", unit_cost: "Custo unit.", cover_days: "Cobertura", min_stock: "Mínimo",
  weekly_profit_at_risk: "Lucro em risco/sem.", data: "Data", diferenca: "Diferença", rupture: "Zerado",
  itens: "Produtos", fechamentos: "Fechamentos de caixa",
};

const MONEY = new Set(["saldo", "limite", "custo", "preco", "unit_cost", "weekly_profit_at_risk", "diferenca"]);
const QTY = new Set(["estoque", "venda_dia", "daily", "stock", "quantity", "min_stock", "cover_days"]);
const HIDDEN = (k: string) => k === "id" || k.endsWith("_id");

function humanize(k: string) {
  const s = k.replace(/_/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const label = (k: string) => LABEL[k] ?? humanize(k);

function fmt(k: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Sim" : "Não";
  if (MONEY.has(k)) return brl(v as string | number);
  if (k === "margem_categoria") return `${(Number(v) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  if (k === "dias" || k === "cover_days") { const n = Number(v); return `${num(n)} ${n === 1 ? "dia" : "dias"}`; }
  if (k === "venda_dia" || k === "daily") return `${num(v as string | number)}/dia`;
  if (QTY.has(k)) return num(v as string | number);
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) return d(v);
  if (typeof v === "number") return num(v);
  if (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v))) return num(v);
  if (typeof v === "object") return Array.isArray(v) ? `${v.length} item(ns)` : "—";
  return String(v);
}

type Col = { key: string; align?: "right" };
function Rows({ rows, cols }: { rows: Record<string, any>[]; cols: Col[] }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-100">
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-slate-50 text-slate-500">
              {cols.map((c) => (
                <th key={c.key} scope="col" className={clsx("whitespace-nowrap px-3 py-2 font-medium", c.align === "right" ? "text-right" : "text-left")}>{label(c.key)}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r, i) => (
              <tr key={r.product_id ?? i}>
                {cols.map((c) => {
                  const v = r[c.key];
                  let content: ReactNode = fmt(c.key, v);
                  let tone = "text-slate-700";
                  if (c.key === "diferenca") tone = Number(v) < 0 ? "font-semibold text-red-700" : Number(v) > 0 ? "font-semibold text-brand-700" : tone;
                  if (c.key === "name") {
                    tone = "font-medium text-ink";
                    content = (
                      <>
                        {String(v)}
                        {r.rupture && <span className="ml-1.5 rounded-full bg-red-50 px-1.5 py-0.5 text-[10px] font-medium text-red-700">zerado</span>}
                      </>
                    );
                  }
                  return <td key={c.key} className={clsx("px-3 py-2", c.align === "right" ? "text-right tabular-nums" : "text-left", tone)}>{content}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function colsFor(rows: Record<string, any>[]): Col[] {
  const keys = Object.keys(rows[0] ?? {}).filter((k) => !HIDDEN(k) && k !== "rupture" && k !== "weekly_profit_at_risk");
  keys.sort((a, b) => (a === "name" ? -1 : b === "name" ? 1 : 0));
  return keys.map((k) => ({ key: k, align: k === "name" || k === "data" ? undefined : "right" }));
}

export default function Evidence({ evidence, kind: _kind, skipKeys }: { evidence: Record<string, any> | null; kind?: string; skipKeys?: string[] }) {
  if (!evidence) return null;
  const entries = Object.entries(evidence).filter(([k]) => !HIDDEN(k) && !skipKeys?.includes(k));
  const facts = entries.filter(([, v]) => !Array.isArray(v) && (typeof v !== "object" || v === null));
  const lists = entries.filter(([, v]) => Array.isArray(v) && v.length > 0 && typeof v[0] === "object");
  if (!facts.length && !lists.length) return null;
  return (
    <div className="space-y-3">
      {facts.length > 0 && (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {facts.map(([k, v]) => (
            <div key={k} className="min-w-0 rounded-2xl bg-slate-50 px-3 py-2.5">
              <dt className="text-xs text-slate-500">{label(k)}</dt>
              <dd className="mt-0.5 break-words text-sm font-semibold tabular-nums text-ink">{fmt(k, v)}</dd>
            </div>
          ))}
        </dl>
      )}
      {lists.map(([k, v]) => (
        <div key={k}>
          <div className="mb-1.5 text-xs font-medium text-slate-500">{label(k)}</div>
          <Rows rows={v as Record<string, any>[]} cols={colsFor(v as Record<string, any>[])} />
        </div>
      ))}
    </div>
  );
}
