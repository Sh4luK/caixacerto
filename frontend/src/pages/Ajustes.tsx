import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Card, ErrorBox, Field, Modal, PageHeader, Table } from "../components/ui";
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
    mutationFn: () => put("/store", { name: s!.name, document: s!.document || null, phone: s!.phone || null, address: s!.address || null, pix_key: s!.pix_key || null, timezone: s!.timezone, allow_negative_stock: s!.allow_negative_stock, target_margin: parseNum(margin).toFixed(2) }),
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

  return (
    <>
      <PageHeader title="Ajustes" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Dados do mercado" actions={<Button onClick={() => saveStore.mutate()} loading={saveStore.isPending}>{saved ? "Salvo" : "Salvar"}</Button>}>
          {s && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2"><Field label="Nome"><input className="input" value={s.name} onChange={set("name")} /></Field></div>
              <Field label="CNPJ/CPF"><input className="input" value={s.document ?? ""} onChange={set("document")} /></Field>
              <Field label="Telefone"><input className="input" value={s.phone ?? ""} onChange={set("phone")} /></Field>
              <div className="sm:col-span-2"><Field label="Endereço"><input className="input" value={s.address ?? ""} onChange={set("address")} /></Field></div>
              <Field label="Chave Pix"><input className="input" value={s.pix_key ?? ""} onChange={set("pix_key")} /></Field>
              <Field label="Fuso horário"><input className="input" value={s.timezone} onChange={set("timezone")} /></Field>
              <Field label="Margem-alvo (%)" hint="Referência da Assessora para preços e margens."><input className="input" inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} /></Field>
              <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={s.allow_negative_stock} onChange={(e) => setS({ ...s, allow_negative_stock: e.target.checked })} />Permitir vender sem estoque</label>
              {s.allow_negative_stock && <p className="text-xs text-amber-700 sm:col-span-2">Estoque negativo mascara furos de cadastro e de recebimento. Use só durante a implantação.</p>}
              <div className="sm:col-span-2"><ErrorBox error={saveStore.error} /></div>
            </div>
          )}
        </Card>
        <Card title="Usuários" padded={false} actions={<Button onClick={() => setUf({ name: "", email: "", password: "", pin: "", role: "operador", unit_id: units[0]?.id ?? "", active: true })}><Plus className="h-4 w-4" />Novo</Button>}>
          <Table>
            <thead className="bg-slate-50"><tr><th className="th">Nome</th><th className="th">Perfil</th><th className="th">Unidade</th><th className="th">Acesso</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {users.data?.map((u) => (
                <tr key={u.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setUf({ id: u.id, name: u.name, email: u.email ?? "", password: "", pin: "", role: u.role, unit_id: u.unit_id ?? "", active: u.active })}>
                  <td className="td">{u.name}{!u.active && <> <Badge>inativo</Badge></>}</td><td className="td">{roleLabel[u.role]}</td>
                  <td className="td">{units.find((x) => x.id === u.unit_id)?.name ?? "Todas"}</td>
                  <td className="td text-xs">{[u.email && "e-mail", u.has_pin && "PIN"].filter(Boolean).join(" + ")}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>

      <Modal open={!!uf} onClose={() => setUf(null)} title={uf?.id ? "Editar usuário" : "Novo usuário"} footer={<Button onClick={() => saveUser.mutate()} loading={saveUser.isPending}>Salvar</Button>}>
        {uf && (
          <div className="space-y-3">
            <Field label="Nome"><input className="input" value={uf.name} onChange={(e) => setUf({ ...uf, name: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Perfil"><select className="input" value={uf.role} disabled={uf.id === me?.id} onChange={(e) => setUf({ ...uf, role: e.target.value as Role })}>{(["operador", "gerente", "admin"] as Role[]).map((r) => <option key={r} value={r}>{roleLabel[r]}</option>)}</select></Field>
              <Field label="Unidade"><select className="input" value={uf.unit_id} onChange={(e) => setUf({ ...uf, unit_id: e.target.value })}><option value="">Todas</option>{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
              <Field label="PIN (4 a 8 dígitos)" hint={uf.id ? "Em branco mantém o atual." : "Login rápido no terminal do caixa."}><input className="input" inputMode="numeric" maxLength={8} value={uf.pin} onChange={(e) => setUf({ ...uf, pin: e.target.value.replace(/\D/g, "") })} /></Field>
              <Field label="E-mail"><input className="input" type="email" value={uf.email} onChange={(e) => setUf({ ...uf, email: e.target.value })} /></Field>
              <div className="col-span-2"><Field label="Senha (mín. 8)" hint={uf.id ? "Em branco mantém a atual." : "Necessária para acesso com e-mail."}><input className="input" type="password" autoComplete="new-password" value={uf.password} onChange={(e) => setUf({ ...uf, password: e.target.value })} /></Field></div>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={uf.active} disabled={uf.id === me?.id} onChange={(e) => setUf({ ...uf, active: e.target.checked })} />Ativo</label>
            <ErrorBox error={saveUser.error} />
          </div>
        )}
      </Modal>
    </>
  );
}
