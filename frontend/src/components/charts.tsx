import {
  Bar, BarChart, CartesianGrid, LabelList, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { brl, shortDate } from "../lib/format";

// Paleta categórica de referência (ordem fixa, validada para daltonismo nos pares adjacentes).
export const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const AXIS = { fontSize: 11, fill: "#666666" };
const GRID = "#e8e8e8";

const compact = (v: number) =>
  Math.abs(v) >= 1000 ? `R$ ${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : `R$ ${v.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`;

function TooltipBox({ active, payload, label, labelFmt }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-md">
      <div className="mb-1 font-medium text-slate-700">{labelFmt ? labelFmt(label) : label}</div>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="flex items-center gap-2 text-slate-700">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
          <span>{p.name}:</span>
          <span className="ml-auto font-semibold tabular-nums">{p.unit === "n" ? p.value : brl(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

/** Faturamento e lucro bruto por dia: mesma unidade (R$), um único eixo. */
export function RevenueProfitChart({ data, height = 260 }: { data: { date: string; revenue: string; profit: string }[]; height?: number }) {
  const rows = data.map((r) => ({ date: r.date, revenue: Number(r.revenue), profit: Number(r.profit) }));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={rows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="date" tickFormatter={shortDate} tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={16} />
        <YAxis tickFormatter={compact} tick={AXIS} tickLine={false} axisLine={false} width={78} />
        <Tooltip content={<TooltipBox labelFmt={shortDate} />} cursor={{ stroke: "#999", strokeDasharray: "3 3" }} />
        <Legend iconType="plainline" wrapperStyle={{ fontSize: 12, color: "#191919" }} />
        <Line type="monotone" dataKey="revenue" name="Faturamento" stroke={SERIES[0]} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "#fff" }} />
        <Line type="monotone" dataKey="profit" name="Lucro bruto" stroke={SERIES[1]} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "#fff" }} />
      </LineChart>
    </ResponsiveContainer>
  );
}

/** Barras horizontais de uma série (magnitude por categoria), com rótulo de valor. */
export function HBars({ data, height }: { data: { label: string; value: number }[]; height?: number }) {
  const h = height ?? Math.max(120, data.length * 30 + 10);
  return (
    <ResponsiveContainer width="100%" height={h}>
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 90, left: 0, bottom: 0 }} barCategoryGap={4}>
        <XAxis type="number" hide />
        <YAxis type="category" dataKey="label" tick={{ ...AXIS, fill: "#191919" }} tickLine={false} axisLine={false} width={150} />
        <Tooltip content={<TooltipBox />} cursor={{ fill: "#f3f4f6" }} />
        <Bar dataKey="value" name="Valor" fill={SERIES[0]} radius={[0, 4, 4, 0]} maxBarSize={18}>
          <LabelList dataKey="value" position="right" formatter={(v: number) => brl(v)} style={{ fontSize: 11, fill: "#191919" }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Colunas de uma série (ex.: faturamento por hora). */
export function VBars({ data, height = 220, valueName = "Faturamento" }: { data: { label: string; value: number }[]; height?: number; valueName?: string }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap={2}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
        <YAxis tickFormatter={compact} tick={AXIS} tickLine={false} axisLine={false} width={78} />
        <Tooltip content={<TooltipBox />} cursor={{ fill: "#f3f4f6" }} />
        <Bar dataKey="value" name={valueName} fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ResponsiveContainer>
  );
}
