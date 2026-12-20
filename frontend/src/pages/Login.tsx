import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import AuthLayout from "../components/AuthLayout";
import { ErrorBox } from "../components/ui";
import { useAuth } from "../lib/auth";

export default function Login({ mode }: { mode: "login" | "signup" }) {
  const { login, signup } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [f, setF] = useState({
    email: (location.state as { email?: string } | null)?.email ?? "",
    password: "",
    store_name: "",
    owner_name: "",
  });
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const isLogin = mode === "login";
  const tabState = { email: f.email };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      if (isLogin) await login(f.email.trim(), f.password);
      else await signup({ store_name: f.store_name.trim(), owner_name: f.owner_name.trim(), email: f.email.trim(), password: f.password });
      navigate("/");
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };

  const tab = (active: boolean) =>
    `flex min-h-[44px] flex-1 items-center justify-center rounded-full text-sm font-semibold transition ${active ? "bg-ink text-white" : "text-slate-600 hover:text-ink"}`;

  return (
    <AuthLayout>
      <nav aria-label="Acesso" className="mb-8 flex gap-1 rounded-full bg-white p-1">
        <Link to="/login" state={tabState} className={tab(isLogin)} aria-current={isLogin ? "page" : undefined}>Entrar</Link>
        <Link to="/cadastro" state={tabState} className={tab(!isLogin)} aria-current={!isLogin ? "page" : undefined}>Criar conta</Link>
      </nav>

      <h1 className="auth-title text-3xl sm:text-4xl">{isLogin ? "Entrar na sua loja" : "Criar sua conta"}</h1>
      <p className="mt-1.5 text-sm text-slate-600">
        {isLogin ? "Use seu e-mail e senha." : "Os dados da loja (CNPJ, endereço e operação) ficam para a próxima etapa."}
      </p>

      <form onSubmit={submit} className="mt-6 space-y-4">
        {!isLogin && (
          <>
            <div>
              <label htmlFor="store_name" className="auth-label">Nome da loja</label>
              <input id="store_name" className="auth-input" required autoComplete="organization" value={f.store_name} onChange={set("store_name")} />
            </div>
            <div>
              <label htmlFor="owner_name" className="auth-label">Seu nome</label>
              <input id="owner_name" className="auth-input" required autoComplete="name" value={f.owner_name} onChange={set("owner_name")} />
            </div>
          </>
        )}
        <div>
          <label htmlFor="email" className="auth-label">E-mail</label>
          <input id="email" className="auth-input" type="email" inputMode="email" autoCapitalize="none" required autoComplete="email" value={f.email} onChange={set("email")} />
        </div>
        <div>
          <div className="flex items-baseline justify-between">
            <label htmlFor="password" className="auth-label">Senha</label>
            {isLogin && <Link to="/esqueci-senha" state={tabState} className="auth-link -my-3 !text-xs">Esqueci a senha</Link>}
          </div>
          <input
            id="password" className="auth-input" type="password" required
            minLength={isLogin ? undefined : 8}
            autoComplete={isLogin ? "current-password" : "new-password"}
            aria-describedby={isLogin ? undefined : "password-hint"}
            value={f.password} onChange={set("password")}
          />
          {!isLogin && <p id="password-hint" className="mt-1.5 text-xs text-slate-600">Mínimo de 8 caracteres.</p>}
        </div>
        {!!err && <div role="alert"><ErrorBox error={err} /></div>}
        <button type="submit" className="auth-btn w-full" disabled={busy}>
          {busy ? (isLogin ? "Entrando…" : "Criando conta…") : isLogin ? "Entrar" : "Criar conta"}
        </button>
      </form>

      {isLogin && (
        <div className="mt-4 text-center">
          <Link to="/terminal" className="auth-link text-slate-600">Terminal de funcionários</Link>
        </div>
      )}
    </AuthLayout>
  );
}
