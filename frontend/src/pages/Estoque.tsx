import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Field, Modal, PageHeader, Spinner, Table, Tabs } from "../components/ui";
import { get, post } from "../lib/api";
import { brl, d, dt, num, parseNum } from "../lib/format";
import type { Product } from "../lib/types";

const KIND_LABEL: Record<string, string> = {
  entrada: "Entrada", saida: "Saída", ajuste: "Inventário", perda: "Perda", venda: "Venda", cancelamento: "Cancelamento",
  compra: "Compra", transferencia_saida: "Transf. saída", transferencia_entrada: "Transf. entrada",
};

export default function Estoque() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"alertas" | "validade" | "todos" | "historico">("alertas");
  const [adj, setAdj] = useState<{ p: Product; kind: string; quantity: string; note: string; unit_cost: string } | null>(null);
  const products = useQuery({ queryKey: ["products", "all"], queryFn: () => get<Product[]>("/products?limit=2000") });
  const moves = useQuery({ queryKey: ["movements"], queryFn: () => get<any[]>("/stock/movements?limit=300"), enabled: tab === "historico" });
  const save = useMutation({
    mutationFn: () => post("/stock/adjust", { product_id: adj!.p.id, kind: adj!.kind, quantity: parseNum(adj!.quantity).toFixed(3), note: adj!.note || null, unit_cost: adj!.unit_cost ? parseNum(adj!.unit_cost).toFixed(2) : null }),
    onSuccess: () => { setAdj(null); qc.invalidateQueries({ queryKey: ["products"] }); qc.invalidateQueries({ queryKey: ["movements"] }); },
  });
  const all = (products.data ?? []).filter((p) => p.active);
  const in15 = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);
  const rows = tab === "alertas" ? all.filter((p) => Number(p.stock) <= 0 || Number(p.stock) < Number(p.min_stock))
    : tab === "validade" ? all.filter((p) => p.expiry_date && p.expiry_date <= in15 && Number(p.stock) > 0).sort((a, b) => a.expiry_date!.localeCompare(b.expiry_date!))
    : all;
  const value = all.reduce((s, p) => s + Math.max(Number(p.stock), 0) * Number(p.cost), 0);

  return (
    <>
      <PageHeader title="Estoque" subtitle={`Valor em estoque (custo) nesta unidade: ${brl(value)}`} />
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: "alertas", label: "Zerados e abaixo do mínimo" }, { id: "validade", label: "Vencendo em 15 dias" },
        { id: "todos", label: "Todos" }, { id: "historico", label: "Movimentações" },
      ]} />
      {tab === "historico" ? (
        <Card padded={false}>
          {moves.isLoading ? <Spinner /> : (
            <Table>
              <thead className="bg-slate-50"><tr><th className="th">Data</th><th className="th">Produto</th><th className="th">Tipo</th><th className="th text-right">Qtd</th><th className="th text-right">Saldo</th><th className="th">Ref.</th><th className="th">Usuário</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {moves.data?.map((m) => (
                  <tr key={m.id}><td className="td">{dt(m.created_at)}</td><td className="td">{m.product_name}</td><td className="td">{KIND_LABEL[m.kind] ?? m.kind}</td>
                    <td className={`td text-right tabular-nums ${Number(m.quantity) < 0 ? "text-red-600" : "text-emerald-700"}`}>{Number(m.quantity) > 0 ? "+" : ""}{num(m.quantity)}</td>
                    <td className="td text-right tabular-nums">{num(m.balance_after)}</td><td className="td text-xs">{m.reference ?? m.note ?? ""}</td><td className="td">{m.user_name}</td></tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      ) : (
        <Card padded={false}>
          {products.isLoading ? <Spinner /> : rows.length === 0 ? <Empty>Nada por aqui.</Empty> : (
            <Table>
              <thead className="bg-slate-50"><tr><th className="th">Produto</th><th className="th text-right">Estoque</th><th className="th text-right">Mínimo</th><th className="th">Validade</th><th className="th">Fornecedor</th><th className="th"></th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td className="td font-medium">{p.name}</td>
                    <td className="td text-right tabular-nums">{Number(p.stock) <= 0 ? <Badge tone="red">{num(p.stock)}</Badge> : num(p.stock)} {p.measure}</td>
                    <td className="td text-right tabular-nums">{num(p.min_stock)}</td>
                    <td className="td">{d(p.expiry_date)}</td><td className="td">{p.supplier_name ?? "—"}</td>
                    <td className="td whitespace-nowrap text-right">
                      {(["entrada", "perda", "ajuste"] as const).map((k) => (
                        <button key={k} className="ml-2 text-xs text-brand-700 hover:underline" onClick={() => setAdj({ p, kind: k, quantity: k === "ajuste" ? String(p.stock).replace(".", ",") : "", note: "", unit_cost: "" })}>{KIND_LABEL[k]}</button>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}
      <Modal open={!!adj} onClose={() => setAdj(null)} title={`${adj ? KIND_LABEL[adj.kind] : ""} — ${adj?.p.name}`}
        footer={<Button onClick={() => save.mutate()} loading={save.isPending}>Confirmar</Button>}>
        {adj && (
          <div className="space-y-3">
            <p className="text-sm text-slate-600">Saldo atual: {num(adj.p.stock)} {adj.p.measure}</p>
            <Field label={adj.kind === "ajuste" ? "Quantidade contada (saldo final)" : "Quantidade"}><input className="input" inputMode="decimal" autoFocus value={adj.quantity} onChange={(e) => setAdj({ ...adj, quantity: e.target.value })} /></Field>
            {adj.kind === "entrada" && <Field label="Custo unitário (atualiza o custo médio)"><input className="input" inputMode="decimal" value={adj.unit_cost} onChange={(e) => setAdj({ ...adj, unit_cost: e.target.value })} /></Field>}
            <Field label="Observação"><input className="input" value={adj.note} onChange={(e) => setAdj({ ...adj, note: e.target.value })} /></Field>
            <ErrorBox error={save.error} />
          </div>
        )}
      </Modal>
    </>
  );
}
