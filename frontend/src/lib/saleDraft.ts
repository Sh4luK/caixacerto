import type { Product } from "./types";

export interface Line { product: Product; quantity: number; unit_price: number }
export interface SaleDraft { cart: Line[]; discount: string; customerId: string; ref: string }

/** Venda em andamento guardada neste aparelho, separada por operador e unidade. */
export const draftKey = (userId: string, unitId: string) => `cc_venda:${userId}:${unitId}`;

export function loadDraft(key: string): SaleDraft | null {
  try {
    const d = JSON.parse(localStorage.getItem(key) ?? "null");
    return d && Array.isArray(d.cart) && typeof d.ref === "string" ? d : null;
  } catch {
    return null;
  }
}

export function saveDraft(key: string, d: SaleDraft) {
  try {
    if (d.cart.length || d.customerId || d.discount) localStorage.setItem(key, JSON.stringify(d));
    else localStorage.removeItem(key);
  } catch { /* sem espaço ou bloqueado: a venda segue só na tela */ }
}

export const clearDraft = (key: string) => localStorage.removeItem(key);

/** Atualiza os itens com o cadastro atual: preço não editado acompanha a tabela; produto inativo sai. */
export function refreshLines(cart: Line[], products: Product[]): { cart: Line[]; messages: string[] } {
  const byId = new Map(products.map((p) => [p.id, p]));
  const messages: string[] = [];
  const next: Line[] = [];
  let changed = false;
  for (const l of cart) {
    const p = byId.get(l.product.id);
    if (!p) { messages.push(`${l.product.name} não está mais à venda e saiu do carrinho.`); changed = true; continue; }
    if (p === l.product) { next.push(l); continue; }
    const edited = l.unit_price !== Number(l.product.effective_price);
    const unit_price = edited ? l.unit_price : Number(p.effective_price);
    if (unit_price !== l.unit_price) messages.push(`O preço de ${p.name} mudou.`);
    if (l.quantity > Number(p.stock)) messages.push(`Estoque de ${p.name}: ${Number(p.stock).toLocaleString("pt-BR")}.`);
    next.push({ ...l, product: p, unit_price });
    changed = true;
  }
  return { cart: changed ? next : cart, messages };
}
