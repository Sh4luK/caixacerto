import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button, ErrorBox, Field } from "../components/ui";
import { useAuth } from "../lib/auth";
import { storage } from "../lib/api";

export default function Login({ mode }: { mode: "login" | "signup" }) {
  const { login, signup } = useAuth();
  const navigate = useNavigate();
  const [f, setF] = useState({ email: "", password: "", store_name: "", owner_name: "", doc_type: "cpf", document: "" });
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      if (mode === "login") await login(f.email, f.password);
      else await signup({ ...f, document: f.document || "" });
      navigate("/");
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 to-slate-100 p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-700 text-lg font-bold text-white">CC</div>
          <h1 className="text-2xl font-semibold">Caixa Certo</h1>
          <p className="text-sm text-slate-500">Gestão do mercado + Assessora de decisões</p>
        </div>
        <form onSubmit={submit} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          {mode === "signup" && (
            <>
              <Field label="Nome da loja"><input className="input" required value={f.store_name} onChange={set("store_name")} /></Field>
              <Field label="Seu nome"><input className="input" required value={f.owner_name} onChange={set("owner_name")} /></Field>
              <div className="grid grid-cols-3 gap-2">
                <Field label="Documento">
                  <select className="input" value={f.doc_type} onChange={set("doc_type")}><option value="cpf">CPF</option><option value="cnpj">CNPJ</option></select>
                </Field>
                <div className="col-span-2"><Field label="Número (opcional)"><input className="input" value={f.document} onChange={set("document")} /></Field></div>
              </div>
            </>
          )}
          <Field label="E-mail"><input className="input" type="email" required autoComplete="email" value={f.email} onChange={set("email")} /></Field>
          <Field label="Senha" hint={mode === "signup" ? "Mínimo de 8 caracteres." : undefined}>
            <input className="input" type="password" required minLength={mode === "signup" ? 8 : 1} autoComplete={mode === "login" ? "current-password" : "new-password"} value={f.password} onChange={set("password")} />
          </Field>
          <ErrorBox error={err} />
          <Button type="submit" className="w-full" loading={busy}>{mode === "login" ? "Entrar" : "Criar conta"}</Button>
          <div className="flex justify-between pt-1 text-sm">
            {mode === "login" ? <Link className="text-brand-700 hover:underline" to="/cadastro">Criar conta</Link> : <Link className="text-brand-700 hover:underline" to="/login">Já tenho conta</Link>}
            {storage.storeId && <Link className="text-slate-600 hover:underline" to="/terminal">Entrar com PIN</Link>}
          </div>
        </form>
      </div>
    </div>
  );
}
