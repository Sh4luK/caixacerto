import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Field, List, ListItem, Modal, PageHeader, Spinner, Stat, Table, Tabs } from "../components/ui";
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
  const [sheet, setSheet] = useState<Product | null>(null);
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

  const lowCount = all.filter((p) => Number(p.stock) <= 0 || Number(p.stock) < Number(p.min_stock)).length;
  const expCount = all.filter((p) => p.expiry_date && p.expiry_date <= in15 && Number(p.stock) > 0).length;

  return (
    <>
      <PageHeader title="Estoque" subtitle={`Valor em estoque (custo) nesta unidade: ${brl(value)}`} />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:mb-6 sm:grid-cols-3"><div className="col-span-2 sm:col-span-1">
        <Stat dark label="Valor em estoque (custo)" value={brl(value)} hint={`${all.length} produtos ativos`} />
        </div><Stat label="Zerados e abaixo do mínimo" value={num(lowCount)} tone={lowCount ? "down" : null} />
        <Stat label="Vencendo em 15 dias" value={num(expCount)} tone={expCount ? "down" : null} />
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: "alertas", label: "Zerados e abaixo do mínimo" }, { id: "validade", label: "Vencendo em 15 dias" },
        { id: "todos", label: "Todos" }, { id: "historico", label: "Movimentações" },
      ]} />
      {tab === "historico" ? (<>
        <div className="sm:hidden">{moves.isLoading ? <Spinner /> : (
          <List>
            {moves.data?.map((m) => (
              <ListItem key={m.id}
                title={m.product_name}
                subtitle={`${dt(m.created_at)} · ${m.user_name}`}
                meta={<><Badge>{KIND_LABEL[m.kind] ?? m.kind}</Badge>{(m.reference ?? m.note) && <span className="truncate text-xs text-slate-500">{m.reference ?? m.note}</span>}</>}
                right={<><div className={`font-semibold tabular-nums ${Number(m.quantity) < 0 ? "text-red-600" : "text-emerald-700"}`}>{Number(m.quantity) > 0 ? "+" : ""}{num(m.quantity)}</div><div className="text-xs text-slate-500">saldo {num(m.balance_after)}</div></>} />
            ))}
          </List>
        )}</div>
        <Card padded={false} className="hidden overflow-hidden sm:block">
          {moves.isLoading ? <Spinner /> : (
            <Table>
              <thead className="bg-canvas/70"><tr><th className="th">Data</th><th className="th">Produto</th><th className="th">Tipo</th><th className="th text-right">Qtd</th><th className="th text-right">Saldo</th><th className="th">Ref.</th><th className="th">Usuário</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {moves.data?.map((m) => (
                  <tr key={m.id}><td className="td">{dt(m.created_at)}</td><td className="td">{m.product_name}</td><td className="td">{KIND_LABEL[m.kind] ?? m.kind}</td>
                    <td className={`td text-right tabular-nums ${Number(m.quantity) < 0 ? "text-red-600" : "text-emerald-700"}`}>{Number(m.quantity) > 0 ? "+" : ""}{num(m.quantity)}</td>
                    <td className="td text-right tabular-nums">{num(m.balance_after)}</td><td className="td text-xs">{m.reference ?? m.note ?? ""}</td><td className="td">{m.user_name}</td></tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card></>
      ) : (<>
        <div className="sm:hidden">{products.isLoading ? <Spinner /> : rows.length === 0 ? <Card><Empty>Nada por aqui.</Empty></Card> : (
          <List>
            {rows.map((p) => (
              <ListItem key={p.id} onClick={() => setSheet(p)}
                title={p.name}
                subtitle={[p.supplier_name, p.expiry_date && `val. ${d(p.expiry_date)}`].filter(Boolean).join(" · ") || undefined}
                meta={<>{Number(p.stock) <= 0 ? <Badge tone="red">zerado</Badge> : Number(p.stock) < Number(p.min_stock) ? <Badge tone="amber">abaixo do mínimo</Badge> : null}<span className="text-xs text-slate-500">mín. {num(p.min_stock)}</span></>}
                right={<div className="font-display text-lg font-bold tabular-nums">{num(p.stock)} <span className="text-xs font-normal text-slate-500">{p.measure}</span></div>} />
            ))}
          </List>
        )}</div>
        <Card padded={false} className="hidden overflow-hidden sm:block">
          {products.isLoading ? <Spinner /> : rows.length === 0 ? <Empty>Nada por aqui.</Empty> : (
            <Table>
              <thead className="bg-canvas/70"><tr><th className="th">Produto</th><th className="th text-right">Estoque</th><th className="th text-right">Mínimo</th><th className="th">Validade</th><th className="th">Fornecedor</th><th className="th"></th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td className="td font-semibold text-ink">{p.name}</td>
                    <td className="td text-right tabular-nums">{Number(p.stock) <= 0 ? <Badge tone="red">{num(p.stock)}</Badge> : num(p.stock)} {p.measure}</td>
                    <td className="td text-right tabular-nums">{num(p.min_stock)}</td>
                    <td className="td">{d(p.expiry_date)}</td><td className="td">{p.supplier_name ?? "—"}</td>
                    <td className="td whitespace-nowrap text-right">
                      {(["entrada", "perda", "ajuste"] as const).map((k) => (
                        <button key={k} className="chip ml-1.5 py-1.5" onClick={() => setAdj({ p, kind: k, quantity: k === "ajuste" ? String(p.stock).replace(".", ",") : "", note: "", unit_cost: "" })}>{KIND_LABEL[k]}</button>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card></>
      )}
      <Modal open={!!sheet} onClose={() => setSheet(null)} title={sheet?.name ?? ""}>
        {sheet && (
          <div className="space-y-3 pb-2">
            <p className="text-sm text-slate-600">Saldo atual: {num(sheet.stock)} {sheet.measure}</p>
            {(["entrada", "perda", "ajuste"] as const).map((k) => (
              <Button key={k} variant={k === "entrada" ? "primary" : "secondary"} size="lg" className="w-full"
                onClick={() => { setAdj({ p: sheet, kind: k, quantity: k === "ajuste" ? String(sheet.stock).replace(".", ",") : "", note: "", unit_cost: "" }); setSheet(null); }}>{KIND_LABEL[k]}</Button>
            ))}
          </div>
        )}
      </Modal>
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
