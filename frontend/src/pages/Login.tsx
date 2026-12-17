import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button, ErrorBox, Field, LeafPanel } from "../components/ui";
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

  const pill = "!rounded-full !px-5 !py-3";
  return (
    <div className="pt-safe pb-safe min-h-[100dvh]">
    <div className="grid min-h-[100dvh] content-start gap-3 p-3 sm:gap-4 sm:p-4 lg:grid-cols-2 lg:content-stretch">
      {/* Celular: faixa compacta no topo; desktop: painel cheio */}
      <LeafPanel className="flex flex-col justify-between !p-4 sm:min-h-[320px] sm:!p-8 lg:min-h-0 lg:!p-12">
        <div className="flex items-center gap-2 text-sm font-medium">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-xs font-extrabold text-ink">CC</span>
          Caixa Certo
          <span className="ml-auto text-xs font-normal text-white/80 sm:hidden">Gestão + AssessorIA de decisões</span>
        </div>
        <div className="mt-10 hidden sm:block">
          <h1 className="display text-6xl sm:text-8xl lg:text-9xl">Caixa<br />Certo</h1>
          <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
            <p className="max-w-xs text-sm leading-snug text-white/80">Gestão do mercado + AssessorIA de decisões</p>
            <div className="glass px-5 py-3">
              <div className="font-display text-2xl font-bold leading-none">PDV + IA</div>
              <div className="mt-1 text-xs text-white/70">vendas, caixa e estoque</div>
            </div>
          </div>
        </div>
      </LeafPanel>
      <div className="flex items-start justify-center pb-4 sm:items-center sm:py-6 lg:p-8">
        <div className="w-full max-w-md">
          <h1 className="display mb-4 text-4xl sm:hidden">{mode === "login" ? "Entrar" : "Criar conta"}</h1>
          <h2 className="display mb-6 hidden text-5xl sm:block">{mode === "login" ? "Entrar" : "Criar conta"}</h2>
          <form onSubmit={submit} className="space-y-3 rounded-3xl bg-white p-5 sm:p-6">
            {mode === "signup" && (
              <>
                <Field label="Nome da loja"><input className={`input ${pill}`} required autoComplete="organization" value={f.store_name} onChange={set("store_name")} /></Field>
                <Field label="Seu nome"><input className={`input ${pill}`} required autoComplete="name" value={f.owner_name} onChange={set("owner_name")} /></Field>
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Documento">
                    <select className={`input ${pill}`} value={f.doc_type} onChange={set("doc_type")}><option value="cpf">CPF</option><option value="cnpj">CNPJ</option></select>
                  </Field>
                  <div className="col-span-2"><Field label="Número (opcional)"><input className={`input ${pill}`} inputMode="numeric" autoComplete="off" value={f.document} onChange={set("document")} /></Field></div>
                </div>
              </>
            )}
            <Field label="E-mail"><input className={`input ${pill}`} type="email" inputMode="email" autoCapitalize="none" required autoComplete="email" value={f.email} onChange={set("email")} /></Field>
            <Field label="Senha" hint={mode === "signup" ? "Mínimo de 8 caracteres." : undefined}>
              <input className={`input ${pill}`} type="password" required minLength={mode === "signup" ? 8 : 1} autoComplete={mode === "login" ? "current-password" : "new-password"} value={f.password} onChange={set("password")} />
            </Field>
            <ErrorBox error={err} />
            <Button type="submit" size="lg" className="w-full" loading={busy}>{mode === "login" ? "Entrar" : "Criar conta"}</Button>
            <div className="flex justify-between pt-1 text-sm">
              {mode === "login" ? <Link className="flex min-h-[44px] items-center font-medium text-brand-700 hover:underline" to="/cadastro">Criar conta</Link> : <Link className="flex min-h-[44px] items-center font-medium text-brand-700 hover:underline" to="/login">Já tenho conta</Link>}
              {storage.storeId && <Link className="flex min-h-[44px] items-center text-slate-600 hover:underline" to="/terminal">Entrar com PIN</Link>}
            </div>
          </form>
        </div>
      </div>
    </div>
    </div>
  );
}
