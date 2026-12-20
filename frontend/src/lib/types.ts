export type Role = "admin" | "gerente" | "operador";
export type Money = string;

export interface User { id: string; name: string; email: string | null; role: Role; unit_id: string | null; active: boolean; has_pin: boolean }
export interface Unit { id: string; name: string; kind: "loja" | "cd"; active: boolean }
export interface Store { id: string; name: string; doc_type: string; document: string | null; phone: string | null; address: string | null; pix_key: string | null; timezone: string; allow_negative_stock: boolean; target_margin: string;
  legal_name: string | null; segment: string | null; size: string | null; register_count: number | null; tax_regime: string | null;
  /** nulo = configuração da loja pendente */ onboarded_at: string | null }

export interface Product {
  id: string; name: string; barcode: string | null; sku: string | null; brand: string | null; category: string; measure: string;
  cost: Money; price: Money; promo_price: Money | null; promo_until: string | null; effective_price: Money;
  min_stock: string; max_stock: string | null; expiry_date: string | null; ncm: string | null;
  supplier_id: string | null; supplier_name: string | null; active: boolean; notes: string | null;
  stock: string; margin_pct: string | null;
}
export interface Supplier { id: string; name: string; phone: string | null; email: string | null; category: string | null; lead_time_days: number }
export interface Customer { id: string; name: string; phone: string | null; document: string | null; address: string | null; credit_limit: Money; active: boolean; balance: Money; oldest_open: string | null }

export type PaymentMethod = "dinheiro" | "pix" | "debito" | "credito" | "fiado" | "boleto";
export type BoletoPlan = "10_20_30" | "20_25_30";
export interface Boleto {
  id: string; sale_id: string; sale_number: number | null; customer_id: string; customer_name: string | null; customer_phone: string | null;
  installment: number; installments: number; amount: Money; due_date: string; status: "aberto" | "pago" | "cancelado"; overdue: boolean;
  digitable_line: string | null; file_name: string | null; paid_at: string | null;
}
/** Pedido do cliente: vira venda em POST /orders/{id}/sale. */
export interface Order {
  id: string; number: number; status: "aberto" | "faturado" | "cancelado"; customer_id: string; customer_name: string | null; user_name: string | null;
  sale_id: string | null; sale_number: number | null; subtotal: Money; discount: Money; total: Money; boleto_plan: BoletoPlan | null; note: string | null; created_at: string;
  items: { product_id: string; name: string; quantity: string; unit_price: Money; total: Money }[];
}
export interface Sale {
  id: string; number: number; status: "concluida" | "cancelada"; unit_id: string; user_id: string; user_name: string | null;
  customer_id: string | null; customer_name: string | null; subtotal: Money; list_subtotal: Money; discount: Money; total: Money;
  change_given: Money; created_at: string; cancelled_at: string | null; cancel_reason: string | null;
  items: { product_id: string; name: string; quantity: string; list_price: Money; unit_price: Money; total: Money }[];
  payments: { method: PaymentMethod; amount: Money }[];
  boleto_plan: BoletoPlan | null; boletos: Boleto[];
}

export interface CashSummary {
  id: string; status: string; opened_at: string; closed_at: string | null; opening_amount: Money; cash_sales: Money;
  movements: Record<string, Money>; sales_by_method: Record<string, Money>; sales_count: number; sales_total: Money;
  expected_cash: Money; counted_amount: Money | null; difference: Money | null; operator?: string;
}

export interface Kpis {
  start: string; end: string; sales_count: number; revenue: Money; cost: Money; gross_profit: Money; margin_pct: string | null;
  avg_ticket: Money; discounts: Money; cancelled_count: number; cancelled_value: Money;
}

export interface Insight {
  id: string; category: string; kind: string; severity: "alta" | "media" | "baixa"; title: string; description: string;
  impact_value: Money; impact_label: string | null; action: Record<string, any> | null; evidence: Record<string, any> | null;
  status: string; unit_id: string | null; unit_name?: string | null; created_at: string; updated_at: string;
}

export interface Purchase {
  id: string; status: "rascunho" | "enviado" | "recebido" | "cancelado"; source: string; note: string | null;
  supplier_id: string | null; supplier_name: string | null; supplier_phone: string | null;
  created_at: string; received_at: string | null; total: Money;
  items: { product_id: string; name: string; quantity: string; unit_cost: Money }[];
}
