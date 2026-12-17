import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Plus, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { ActionBar, Badge, Button, Card, Empty, ErrorBox, Field, List, ListItem, Modal, PageHeader, Spinner, Table } from "../components/ui";
import { api, download, get, post, put } from "../lib/api";
import { brl, d, num, parseNum, pct } from "../lib/format";
import type { Product, Supplier } from "../lib/types";

type Form = Record<string, string | boolean>;
const MEASURES = ["un", "kg", "l", "pct", "cx", "fd", "dz"];
const DEFAULT_CATS = ["Mercearia", "Bebidas", "Higiene", "Limpeza", "Hortifruti", "Descartáveis", "Padaria", "Frios", "Doces", "Variados"];

const toForm = (p?: Product): Form => ({
  name: p?.name ?? "", barcode: p?.barcode ?? "", brand: p?.brand ?? "", category: p?.category ?? "Mercearia", measure: p?.measure ?? "un",
  cost: p ? String(p.cost).replace(".", ",") : "", price: p ? String(p.price).replace(".", ",") : "",
  promo_price: p?.promo_price ? String(p.promo_price).replace(".", ",") : "", promo_until: p?.promo_until ?? "",
  min_stock: p ? String(p.min_stock).replace(".", ",") : "0", max_stock: p?.max_stock ? String(p.max_stock) : "",
  expiry_date: p?.expiry_date ?? "", supplier_id: p?.supplier_id ?? "", ncm: p?.ncm ?? "", active: p?.active ?? true,
  initial_stock: "",
});

export default function Produtos() {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [edit, setEdit] = useState<{ id?: string; f: Form } | null>(null);
  const [importRes, setImportRes] = useState<any>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const list = useQuery({ queryKey: ["products", "all"], queryFn: () => get<Product[]>("/products?limit=2000") });
  const sups = useQuery({ queryKey: ["suppliers"], queryFn: () => get<Supplier[]>("/suppliers") });
  const cats = [...new Set([...DEFAULT_CATS, ...(list.data ?? []).map((p) => p.category)])].sort();

  const save = useMutation({
    mutationFn: ({ id, f }: { id?: string; f: Form }) => {
      const n = (k: string) => (f[k] === "" ? null : parseNum(String(f[k])).toFixed(k.includes("stock") ? 3 : 2));
      const body = {
        name: f.name, barcode: f.barcode || null, brand: f.brand || null, category: f.category, measure: f.measure,
        cost: n("cost") ?? "0", price: n("price") ?? "0", promo_price: n("promo_price"), promo_until: f.promo_until || null,
        min_stock: n("min_stock") ?? "0", max_stock: n("max_stock"), expiry_date: f.expiry_date || null,
        supplier_id: f.supplier_id || null, ncm: f.ncm || null, active: f.active, initial_stock: id ? null : n("initial_stock"),
      };
      return id ? put(`/products/${id}`, body) : post("/products", body);
    },
    onSuccess: () => { setEdit(null); qc.invalidateQueries({ queryKey: ["products"] }); },
  });
  const imp = useMutation({
    mutationFn: (file: File) => { const fd = new FormData(); fd.append("file", file); return api("/products/import", { method: "POST", form: fd }); },
    onSuccess: (r) => { setImportRes(r); qc.invalidateQueries({ queryKey: ["products"] }); },
  });

  const rows = (list.data ?? []).filter((p) => (!cat || p.category === cat) &&
    (!q || p.name.toLowerCase().includes(q.toLowerCase()) || p.barcode === q || p.brand?.toLowerCase().includes(q.toLowerCase())));
  const f = edit?.f;
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => edit && setEdit({ ...edit, f: { ...edit.f, [k]: e.target.value } });
  const cost = f ? parseNum(String(f.cost)) : NaN;
  const price = f ? parseNum(String(f.price)) : NaN;
  const margin = price > 0 && cost >= 0 ? ((price - cost) / price) * 100 : null;

  return (
    <>
      <PageHeader title="Produtos" subtitle={`${list.data?.length ?? 0} cadastrados`} actions={<>
        <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && imp.mutate(e.target.files[0])} />
        <Button variant="secondary" onClick={() => fileRef.current?.click()} loading={imp.isPending}><Upload className="h-4 w-4" />Importar CSV</Button>
        <Button variant="secondary" onClick={() => download("/products/export.csv", "produtos.csv")}><Download className="h-4 w-4" />Exportar</Button>
        <Button className="hidden sm:inline-flex" onClick={() => setEdit({ f: toForm() })}><Plus className="h-4 w-4" />Novo produto</Button>
      </>} />
      <div className="lg sticky top-[calc(env(safe-area-inset-top)+3.75rem)] z-20 -mx-4 mb-4 space-y-2 px-4 py-2.5 sm:static sm:mx-0 sm:mb-5 sm:space-y-3 sm:bg-none sm:p-0 sm:shadow-none sm:backdrop-blur-none lg:top-0 sm:before:hidden">
        <input className="input w-full rounded-full px-5 py-3 sm:max-w-md" type="search" enterKeyHint="search" autoComplete="off" placeholder="Buscar nome, marca ou código" aria-label="Buscar produto" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0" role="group" aria-label="Categorias">
          <button className={cat === "" ? "chip chip-active" : "chip"} aria-pressed={cat === ""} onClick={() => setCat("")}>Todas as categorias</button>
          {cats.map((c) => <button key={c} className={cat === c ? "chip chip-active" : "chip"} aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>)}
        </div>
      </div>
      <div className="sm:hidden">{list.isLoading ? <Spinner /> : rows.length === 0 ? <Card><Empty>Nenhum produto.</Empty></Card> : (
        <List>
          {rows.map((p) => {
            const m = p.margin_pct === null ? null : Number(p.margin_pct);
            const promo = Number(p.effective_price) < Number(p.price);
            return (
              <ListItem key={p.id} onClick={() => setEdit({ id: p.id, f: toForm(p) })}
                title={p.name}
                subtitle={[p.brand, p.category].filter(Boolean).join(" · ")}
                meta={<>
                  {Number(p.stock) <= 0 ? <Badge tone="red">sem estoque</Badge> : Number(p.stock) < Number(p.min_stock) ? <Badge tone="amber">baixo: {num(p.stock)} {p.measure}</Badge> : <Badge>{num(p.stock)} {p.measure}</Badge>}
                  {m !== null && m < 15 && <Badge tone={m < 0 ? "red" : "amber"}>margem {pct(m)}</Badge>}
                  {p.expiry_date && <Badge>val. {d(p.expiry_date)}</Badge>}
                  {!p.active && <Badge>inativo</Badge>}
                </>}
                right={<div className="font-semibold tabular-nums">{promo && <div className="text-xs font-normal text-slate-400 line-through">{brl(p.price)}</div>}{brl(p.effective_price)}</div>} />
            );
          })}
        </List>
      )}</div>
      <div className="h-20 sm:hidden" />
      <ActionBar className="sm:hidden">
        <Button className="w-full" size="lg" onClick={() => setEdit({ f: toForm() })}><Plus className="h-5 w-5" />Novo produto</Button>
      </ActionBar>
      <Card padded={false} className="hidden overflow-hidden sm:block">
        {list.isLoading ? <Spinner /> : rows.length === 0 ? <Empty>Nenhum produto.</Empty> : (
          <Table>
            <thead className="bg-canvas/70"><tr><th className="th">Produto</th><th className="th">Categoria</th><th className="th text-right">Custo</th><th className="th text-right">Preço</th><th className="th text-right">Margem</th><th className="th text-right">Estoque</th><th className="th">Validade</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((p) => {
                const m = p.margin_pct === null ? null : Number(p.margin_pct);
                return (
                  <tr key={p.id} className="cursor-pointer hover:bg-canvas" onClick={() => setEdit({ id: p.id, f: toForm(p) })}>
                    <td className="td"><div className="font-semibold text-ink">{p.name}</div><div className="text-xs text-slate-500">{[p.brand, p.barcode].filter(Boolean).join(" · ")}</div></td>
                    <td className="td"><span className="mr-1.5">{p.category}</span>{!p.active && <Badge>inativo</Badge>}</td>
                    <td className="td text-right tabular-nums">{brl(p.cost)}</td>
                    <td className="td text-right tabular-nums">{Number(p.effective_price) < Number(p.price) ? <><span className="text-xs text-slate-400 line-through">{brl(p.price)}</span> {brl(p.effective_price)}</> : brl(p.price)}</td>
                    <td className="td text-right">{m === null ? "—" : <span className={m < 0 ? "font-semibold text-red-600" : m < 15 ? "text-amber-700" : ""}>{pct(m)}</span>}</td>
                    <td className="td text-right tabular-nums">{Number(p.stock) <= 0 ? <Badge tone="red">0</Badge> : Number(p.stock) < Number(p.min_stock) ? <Badge tone="amber">{num(p.stock)}</Badge> : num(p.stock)} <span className="text-xs text-slate-400">{p.measure}</span></td>
                    <td className="td">{d(p.expiry_date)}</td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Editar produto" : "Novo produto"} wide
        footer={<Button onClick={() => edit && save.mutate(edit)} loading={save.isPending}>Salvar</Button>}>
        {f && (
          <div className="grid gap-3 sm:grid-cols-6">
            <div className="sm:col-span-4"><Field label="Nome"><input className="input" autoComplete="off" value={String(f.name)} onChange={set("name")} /></Field></div>
            <div className="sm:col-span-2"><Field label="Código de barras"><input className="input" inputMode="numeric" autoComplete="off" value={String(f.barcode)} onChange={set("barcode")} /></Field></div>
            <div className="sm:col-span-2"><Field label="Marca"><input className="input" value={String(f.brand)} onChange={set("brand")} /></Field></div>
            <div className="sm:col-span-2"><Field label="Categoria"><input className="input" list="cats" value={String(f.category)} onChange={set("category")} /><datalist id="cats">{cats.map((c) => <option key={c} value={c} />)}</datalist></Field></div>
            <div className="sm:col-span-2"><Field label="Unidade"><select className="input" value={String(f.measure)} onChange={set("measure")}>{MEASURES.map((m) => <option key={m}>{m}</option>)}</select></Field></div>
            <div className="sm:col-span-2"><Field label="Custo (R$)"><input className="input" inputMode="decimal" value={String(f.cost)} onChange={set("cost")} /></Field></div>
            <div className="sm:col-span-2"><Field label="Preço de venda (R$)" hint={margin !== null ? `Margem ${pct(margin)}` : undefined}><input className="input" inputMode="decimal" value={String(f.price)} onChange={set("price")} /></Field></div>
            <div className="sm:col-span-2"><Field label="Fornecedor"><select className="input" value={String(f.supplier_id)} onChange={set("supplier_id")}><option value="">—</option>{sups.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field></div>
            <div className="sm:col-span-2"><Field label="Preço promocional"><input className="input" inputMode="decimal" value={String(f.promo_price)} onChange={set("promo_price")} /></Field></div>
            <div className="sm:col-span-2"><Field label="Promoção até"><input type="date" className="input" value={String(f.promo_until)} onChange={set("promo_until")} /></Field></div>
            <div className="sm:col-span-2"><Field label="Validade (lote atual)"><input type="date" className="input" value={String(f.expiry_date)} onChange={set("expiry_date")} /></Field></div>
            <div className="sm:col-span-2"><Field label="Estoque mínimo"><input className="input" inputMode="decimal" value={String(f.min_stock)} onChange={set("min_stock")} /></Field></div>
            <div className="sm:col-span-2"><Field label="Estoque máximo"><input className="input" inputMode="decimal" value={String(f.max_stock)} onChange={set("max_stock")} /></Field></div>
            <div className="sm:col-span-2"><Field label="NCM"><input className="input" inputMode="numeric" value={String(f.ncm)} onChange={set("ncm")} /></Field></div>
            {!edit?.id && <div className="sm:col-span-2"><Field label="Estoque inicial (unidade atual)"><input className="input" inputMode="decimal" value={String(f.initial_stock)} onChange={set("initial_stock")} /></Field></div>}
            <label className="flex items-center gap-2 text-sm sm:col-span-6"><input type="checkbox" className="h-4 w-4 accent-brand-800" checked={!!f.active} onChange={(e) => setEdit({ ...edit!, f: { ...f, active: e.target.checked } })} /> Ativo para venda</label>
            {edit?.id && <p className="text-xs text-slate-500 sm:col-span-6">Para alterar o estoque use a tela Estoque (entrada, perda ou inventário): toda mudança fica registrada.</p>}
            <div className="sm:col-span-6"><ErrorBox error={save.error} /></div>
          </div>
        )}
      </Modal>

      <Modal open={!!importRes || !!imp.error} onClose={() => { setImportRes(null); imp.reset(); }} title="Importação de produtos">
        <ErrorBox error={imp.error} />
        {importRes && (
          <div className="text-sm">
            <p>{importRes.created} criados, {importRes.updated} atualizados (por código de barras).</p>
            {importRes.errors.length > 0 && <ul className="mt-2 list-disc pl-5 text-red-700">{importRes.errors.map((e: any) => <li key={e.linha}>Linha {e.linha}: {e.erro}</li>)}</ul>}
          </div>
        )}
        <p className="mt-3 text-xs text-slate-500">Colunas aceitas: nome; codigo_barras; marca; categoria; unidade; custo; preco; estoque; estoque_minimo; ativo. Separador ; ou , e decimais com vírgula.</p>
      </Modal>
    </>
  );
}
