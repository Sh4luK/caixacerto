const brlFmt = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const numFmt = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });

export const brl = (v: string | number | null | undefined) => brlFmt.format(Number(v ?? 0));
export const num = (v: string | number | null | undefined) => numFmt.format(Number(v ?? 0));
export const pct = (v: string | number | null | undefined) => (v === null || v === undefined ? "—" : `${Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`);
export const dt = (v: string | null | undefined) => (v ? new Date(v).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
export const d = (v: string | null | undefined) => {
  if (!v) return "—";
  const [y, m, day] = v.slice(0, 10).split("-");
  return `${day}/${m}/${y}`;
};
export const shortDate = (v: string) => { const [, m, day] = v.slice(0, 10).split("-"); return `${day}/${m}`; };

export const paymentLabel: Record<string, string> = { dinheiro: "Dinheiro", pix: "Pix", debito: "Débito", credito: "Crédito", fiado: "Fiado", boleto: "Boleto" };
export const boletoPlans = [
  { id: "10_20_30", days: [10, 20, 30], label: "10, 20 e 30 dias" },
  { id: "20_25_30", days: [20, 25, 30], label: "20, 25 e 30 dias" },
] as const;
export const roleLabel: Record<string, string> = { admin: "Administrador", gerente: "Gerente", operador: "Operador de caixa" };

/** Converte "12,50" ou "12.50" em número. */
export const parseNum = (v: string) => {
  const s = v.trim().replace(/\s|R\$/g, "");
  if (!s) return NaN;
  return Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s);
};

export const today = () => {
  const n = new Date();
  return new Date(n.getTime() - n.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
export const daysAgo = (k: number) => {
  const n = new Date(Date.now() - k * 86400000);
  return new Date(n.getTime() - n.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

export function whatsappLink(phone: string | null | undefined, text: string) {
  const digits = (phone ?? "").replace(/\D/g, "");
  const full = digits.length <= 11 ? `55${digits}` : digits;
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}
