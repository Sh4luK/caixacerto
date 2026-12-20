import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import AuthLayout from "../components/AuthLayout";
import { ErrorBox } from "../components/ui";
import { ApiError, post } from "../lib/api";
import { useAuth } from "../lib/auth";

function readToken(): string {
  const m = /[#&]token=([^&]*)/.exec(window.location.hash);
  if (!m) return "";
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}

function Forgot() {
  const location = useLocation();
  const [email, setEmail] = useState((location.state as { email?: string } | null)?.email ?? "");
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ email_configured: boolean } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      setSent(await post<{ email_configured: boolean }>("/auth/forgot", { email: email.trim() }));
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1 className="auth-title text-3xl sm:text-4xl">Esqueci a senha</h1>
      <p className="mt-1.5 text-sm text-slate-600">Informe o e-mail da conta para receber um link de redefinição.</p>
      {sent ? (
        <div className="mt-6 space-y-3" role="status">
          {sent.email_configured ? (
            <p className="rounded-2xl border border-slate-300 bg-white p-4 text-sm text-slate-800">
              Se houver uma conta com este e-mail, enviamos um link válido por 60 minutos.
            </p>
          ) : (
            <p className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              O envio de e-mail ainda não está configurado neste servidor, então nada foi enviado. Se houver uma conta com este e-mail, quem administra o servidor encontra o link, válido por 60 minutos, no log do backend.
            </p>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="email" className="auth-label">E-mail</label>
            <input id="email" className="auth-input" type="email" inputMode="email" autoCapitalize="none" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          {!!err && <div role="alert"><ErrorBox error={err} /></div>}
          <button type="submit" className="auth-btn w-full" disabled={busy}>{busy ? "Enviando…" : "Enviar link"}</button>
        </form>
      )}
      <div className="mt-4 text-center"><Link to="/login" className="auth-link">Voltar para entrar</Link></div>
    </>
  );
}

function Reset() {
  const { logout } = useAuth();
  // Lê no inicializador: o StrictMode executa efeitos duas vezes e o fragmento já teria sido limpo.
  const [token] = useState(() => {
    const t = readToken();
    if (t) history.replaceState(null, "", window.location.pathname + window.location.search);
    return t;
  });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [invalid, setInvalid] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const askAnother = (
    <div className="mt-4 text-center"><Link to="/esqueci-senha" className="auth-link">Pedir outro link</Link></div>
  );

  if (!token || invalid) {
    return (
      <>
        <h1 className="auth-title text-3xl sm:text-4xl">Link inválido ou expirado</h1>
        <p className="mt-1.5 text-sm text-slate-600" role="alert">
          {token ? "Este link não vale mais. Ele expira em 60 minutos e só pode ser usado uma vez." : "Não encontramos o código de redefinição neste endereço. Abra o link completo recebido por e-mail."}
        </p>
        <Link to="/esqueci-senha" className="auth-btn mt-6 w-full">Pedir outro link</Link>
        <div className="mt-2 text-center"><Link to="/login" className="auth-link">Voltar para entrar</Link></div>
      </>
    );
  }

  if (done) {
    return (
      <>
        <h1 className="auth-title text-3xl sm:text-4xl">Senha alterada</h1>
        <p className="mt-1.5 text-sm text-slate-600" role="status">Pronto! Sua senha foi redefinida. Entre novamente com a nova senha.</p>
        <Link to="/login" className="auth-btn mt-6 w-full">Ir para entrar</Link>
      </>
    );
  }

  const mismatch = confirm.length > 0 && confirm !== password;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) { setErr(new Error("A senha precisa ter pelo menos 8 caracteres.")); return; }
    if (password !== confirm) { setErr(new Error("As senhas não são iguais.")); return; }
    setBusy(true);
    setErr(null);
    try {
      await post("/auth/reset", { token, password });
      logout(); // sessões antigas deixam de valer
      setDone(true);
    } catch (x) {
      if (x instanceof ApiError && x.status === 400) setInvalid(true);
      else setErr(x);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1 className="auth-title text-3xl sm:text-4xl">Criar nova senha</h1>
      <p className="mt-1.5 text-sm text-slate-600">Escolha uma senha com pelo menos 8 caracteres.</p>
      <form onSubmit={submit} className="mt-6 space-y-4">
        <div>
          <label htmlFor="new-password" className="auth-label">Nova senha</label>
          <input id="new-password" className="auth-input" type="password" required minLength={8} autoComplete="new-password" aria-describedby="pw-hint" value={password} onChange={(e) => setPassword(e.target.value)} />
          <p id="pw-hint" className="mt-1.5 text-xs text-slate-600">Mínimo de 8 caracteres.</p>
        </div>
        <div>
          <label htmlFor="confirm-password" className="auth-label">Confirmar nova senha</label>
          <input id="confirm-password" className="auth-input" type="password" required minLength={8} autoComplete="new-password" aria-invalid={mismatch || undefined} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          {mismatch && <p className="mt-1.5 text-xs text-red-700">As senhas não são iguais.</p>}
        </div>
        {!!err && <div role="alert"><ErrorBox error={err} /></div>}
        <button type="submit" className="auth-btn w-full" disabled={busy}>{busy ? "Salvando…" : "Salvar nova senha"}</button>
      </form>
      {askAnother}
    </>
  );
}

export default function Password({ mode }: { mode: "forgot" | "reset" }) {
  return <AuthLayout>{mode === "forgot" ? <Forgot /> : <Reset />}</AuthLayout>;
}
