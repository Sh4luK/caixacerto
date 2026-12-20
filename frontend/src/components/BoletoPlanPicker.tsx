import clsx from "clsx";
import { boletoPlans, brl } from "../lib/format";
import type { BoletoPlan } from "../lib/types";

/** Prévia das parcelas: mesma regra do servidor (a sobra de centavos vai para as primeiras). */
export function splitBoleto(total: number, plan: BoletoPlan) {
  const days = boletoPlans.find((p) => p.id === plan)!.days;
  const cents = Math.round(total * 100);
  const base = Math.floor(cents / days.length);
  const now = new Date();
  return days.map((n, i) => ({
    amount: (base + (i < cents % days.length ? 1 : 0)) / 100,
    due: new Date(now.getFullYear(), now.getMonth(), now.getDate() + n).toLocaleDateString("pt-BR"),
  }));
}

/** Escolha dos prazos do boleto em 3x, com prévia de valores e vencimentos. */
export default function BoletoPlanPicker({ value, onChange, total }: { value: BoletoPlan | null; onChange: (p: BoletoPlan) => void; total: number }) {
  return (
    <div>
      <div className="mb-2 text-xs font-medium text-slate-600">Boleto em 3x, com vencimento em</div>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Prazos do boleto">
        {boletoPlans.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={value === p.id} onClick={() => onChange(p.id)}
            className={clsx("chip press min-h-[48px] flex-1 px-4 text-sm", value === p.id && "chip-active")}>{p.label}</button>
        ))}
      </div>
      {value && total > 0 && (
        <ul className="mt-3 divide-y divide-ink/10 rounded-2xl bg-white px-4 text-sm">
          {splitBoleto(total, value).map((x, i) => (
            <li key={i} className="flex justify-between py-2"><span className="text-slate-600">{i + 1}ª parcela · {x.due}</span><span className="font-semibold tabular-nums">{brl(x.amount)}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}
