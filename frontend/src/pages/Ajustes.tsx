import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { ActionBar, Badge, Button, Card, ErrorBox, Field, ListItem, Modal, PageHeader, Table } from "../components/ui";
import { get, put, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { parseNum, roleLabel } from "../lib/format";
import type { Role, Store, User } from "../lib/types";

type UserForm = { id?: string; name: string; email: string; password: string; pin: string; role: Role; unit_id: string; active: boolean };

export default function Ajustes() {
  const qc = useQueryClient();
  const { store, units, user: me, reload } = useAuth();
  const [s, setS] = useState<Store | null>(store);
  const [margin, setMargin] = useState("");
  const [saved, setSaved] = useState(false);
  const [uf, setUf] = useState<UserForm | null>(null);
  useEffect(() => { setS(store); setMargin(store ? String(store.target_margin).replace(".", ",") : ""); }, [store]);
  const users = useQuery({ queryKey: ["users"], queryFn: () => get<User[]>("/users") });

  const saveStore = useMutation({
    mutationFn: () => put("/store", { name: s!.name, document: s!.document || null, phone: s!.phone || null, address: s!.address || null, pix_key: s!.pix_key || null, legal_name: s!.legal_name?.trim() || null, segment: s!.segment || null, size: s!.size || null, register_count: s!.register_count || null, tax_regime: s!.doc_type === "cnpj" ? s!.tax_regime || null : null, timezone: s!.timezone, allow_negative_stock: s!.allow_negative_stock, target_margin: parseNum(margin).toFixed(2) }),
    onSuccess: async () => { await reload(); setSaved(true); setTimeout(() => setSaved(false), 2500); },
  });
  const saveUser = useMutation({
    mutationFn: () => {
      const b = { name: uf!.name, email: uf!.email || null, password: uf!.password || null, pin: uf!.pin || null, role: uf!.role, unit_id: uf!.unit_id || null, active: uf!.active };
      return uf!.id ? put(`/users/${uf!.id}`, b) : post("/users", b);
    },
    onSuccess: () => { setUf(null); qc.invalidateQueries({ queryKey: ["users"] }); },
  });
  const set = (k: keyof Store) => (e: React.ChangeEvent<HTMLInputElement>) => s && setS({ ...s, [k]: e.target.value });

  const saveBtn = <Button className="w-full lg:w-auto" onClick={() => saveStore.mutate()} loading={saveStore.isPending}>{saved ? "Salvo" : "Salvar"}</Button>;

  return (
    <>
      <PageHeader title="Ajustes" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Dados do mercado" className="min-w-0" actions={<div className="hidden lg:block">{saveBtn}</div>}>
          {s && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2"><Field label="Nome"><input className="input" autoComplete="organization" value={s.name} onChange={set("name")} /></Field></div>
              <Field label="CNPJ/CPF" hint="Quem usa CPF pode trocar por um CNPJ aqui."><input className="input" inputMode="numeric" autoComplete="off" value={s.document ?? ""} onChange={set("document")} /></Field>
              <Field label="Telefone"><input className="input" type="tel" inputMode="tel" autoComplete="tel" value={s.phone ?? ""} onChange={set("phone")} /></Field>
              <div className="sm:col-span-2"><Field label="Endereço"><input className="input" autoComplete="street-address" value={s.address ?? ""} onChange={set("address")} /></Field></div>
              <Field label="Razão social"><input className="input" autoComplete="off" maxLength={160} value={s.legal_name ?? ""} onChange={set("legal_name")} /></Field>
              <Field label="Segmento"><select className="input" value={s.segment ?? ""} onChange={(e) => setS({ ...s, segment: e.target.value || null })}><option value="">Não informado</option>{[["mercado", "Mercado"], ["padaria", "Padaria"], ["hortifruti", "Hortifrúti"], ["conveniencia", "Conveniência"], ["acougue", "Açougue"], ["bebidas", "Bebidas"], ["outro", "Outro"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
              <Field label="Porte"><select className="input" value={s.size ?? ""} onChange={(e) => setS({ ...s, size: e.target.value || null })}><option value="">Não informado</option>{[["mei", "MEI"], ["me", "Microempresa"], ["pequena", "Pequena empresa"], ["media", "Média empresa"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
              <Field label="Caixas/PDVs"><input className="input" inputMode="numeric" autoComplete="off" maxLength={2} value={s.register_count ?? ""} onChange={(e) => setS({ ...s, register_count: Number(e.target.value.replace(/\D/g, "")) || null })} /></Field>
              {s.doc_type === "cnpj" && <Field label="Regime tributário"><select className="input" value={s.tax_regime ?? ""} onChange={(e) => setS({ ...s, tax_regime: e.target.value || null })}><option value="">Não informado</option>{[["mei", "MEI"], ["simples_nacional", "Simples Nacional"], ["lucro_presumido", "Lucro Presumido"], ["lucro_real", "Lucro Real"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>}
              <Field label="Chave Pix"><input className="input" autoComplete="off" autoCapitalize="none" value={s.pix_key ?? ""} onChange={set("pix_key")} /></Field>
              <Field label="Fuso horário"><input className="input" autoComplete="off" autoCapitalize="none" value={s.timezone} onChange={set("timezone")} /></Field>
              <Field label="Margem-alvo (%)" hint="Referência da AssessorIA para preços e margens."><input className="input" inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} /></Field>
              <label className="flex min-h-[44px] items-center gap-2 self-end text-sm"><input type="checkbox" className="h-5 w-5 accent-brand-800" checked={s.allow_negative_stock} onChange={(e) => setS({ ...s, allow_negative_stock: e.target.checked })} />Permitir vender sem estoque</label>
              {s.allow_negative_stock && <p className="text-xs text-amber-700 sm:col-span-2">Estoque negativo mascara furos de cadastro e de recebimento. Use só durante a implantação.</p>}
              <div className="sm:col-span-2"><ErrorBox error={saveStore.error} /></div>
            </div>
          )}
        </Card>
        <Card title="Usuários" padded={false} className="min-w-0 overflow-hidden" actions={<Button onClick={() => setUf({ name: "", email: "", password: "", pin: "", role: "operador", unit_id: units[0]?.id ?? "", active: true })}><Plus className="h-4 w-4" />Novo</Button>}>
          <div className="divide-y divide-slate-100 sm:hidden">
            {users.data?.map((u) => (
              <ListItem key={u.id} onClick={() => setUf({ id: u.id, name: u.name, email: u.email ?? "", password: "", pin: "", role: u.role, unit_id: u.unit_id ?? "", active: u.active })}
                title={u.name} subtitle={`${roleLabel[u.role]} · ${units.find((x) => x.id === u.unit_id)?.name ?? "Todas"}`}
                meta={<>{!u.active && <Badge>inativo</Badge>}{[u.email && "e-mail", u.has_pin && "PIN"].filter(Boolean).map((t) => <Badge key={String(t)} tone="slate">{t}</Badge>)}</>} />
            ))}
          </div>
          <div className="hidden sm:block"><Table>
            <thead className="bg-canvas/70"><tr><th className="th">Nome</th><th className="th">Perfil</th><th className="th">Unidade</th><th className="th">Acesso</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {users.data?.map((u) => (
                <tr key={u.id} className="cursor-pointer hover:bg-canvas" onClick={() => setUf({ id: u.id, name: u.name, email: u.email ?? "", password: "", pin: "", role: u.role, unit_id: u.unit_id ?? "", active: u.active })}>
                  <td className="td font-semibold text-ink">{u.name}{!u.active && <> <Badge>inativo</Badge></>}</td><td className="td">{roleLabel[u.role]}</td>
                  <td className="td">{units.find((x) => x.id === u.unit_id)?.name ?? "Todas"}</td>
                  <td className="td text-xs">{[u.email && "e-mail", u.has_pin && "PIN"].filter(Boolean).join(" + ")}</td>
                </tr>
              ))}
            </tbody>
          </Table></div>
        </Card>
      </div>

      <ActionBar className="lg:hidden">{saveBtn}</ActionBar>
      <div className="h-20 lg:hidden" />

      <Modal open={!!uf} onClose={() => setUf(null)} title={uf?.id ? "Editar usuário" : "Novo usuário"} footer={<Button onClick={() => saveUser.mutate()} loading={saveUser.isPending}>Salvar</Button>}>
        {uf && (
          <div className="space-y-3">
            <Field label="Nome"><input className="input" autoComplete="off" value={uf.name} onChange={(e) => setUf({ ...uf, name: e.target.value })} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Perfil"><select className="input" value={uf.role} disabled={uf.id === me?.id} onChange={(e) => setUf({ ...uf, role: e.target.value as Role })}>{(["operador", "gerente", "admin"] as Role[]).map((r) => <option key={r} value={r}>{roleLabel[r]}</option>)}</select></Field>
              <Field label="Unidade"><select className="input" value={uf.unit_id} onChange={(e) => setUf({ ...uf, unit_id: e.target.value })}><option value="">Todas</option>{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
              <Field label="PIN (4 a 6 dígitos)" hint={(uf.id ? "Em branco mantém o atual. " : "") + "Deve ser único na loja; login rápido no terminal."}><input className="input" inputMode="numeric" autoComplete="off" maxLength={6} value={uf.pin} onChange={(e) => setUf({ ...uf, pin: e.target.value.replace(/\D/g, "") })} /></Field>
              <Field label="E-mail"><input className="input" type="email" inputMode="email" autoComplete="off" autoCapitalize="none" value={uf.email} onChange={(e) => setUf({ ...uf, email: e.target.value })} /></Field>
              <div className="sm:col-span-2"><Field label="Senha (mín. 8)" hint={uf.id ? "Em branco mantém a atual." : "Necessária para acesso com e-mail."}><input className="input" type="password" autoComplete="new-password" value={uf.password} onChange={(e) => setUf({ ...uf, password: e.target.value })} /></Field></div>
            </div>
            <label className="flex min-h-[44px] items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5 accent-brand-800" checked={uf.active} disabled={uf.id === me?.id} onChange={(e) => setUf({ ...uf, active: e.target.checked })} />Ativo</label>
            <ErrorBox error={saveUser.error} />
          </div>
        )}
      </Modal>
    </>
  );
}
