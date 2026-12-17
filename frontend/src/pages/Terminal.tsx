import { useQuery } from "@tanstack/react-query";
import { Delete } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button, ErrorBox, Spinner } from "../components/ui";
import { get, storage } from "../lib/api";
import { useAuth } from "../lib/auth";
import { roleLabel } from "../lib/format";

export default function Terminal() {
  const { pinLogin } = useAuth();
  const navigate = useNavigate();
  const storeId = storage.storeId;
  const users = useQuery({
    queryKey: ["terminal-users", storeId],
    queryFn: () => get<{ id: string; name: string; role: string }[]>(`/auth/terminal/${storeId}/users`),
    enabled: !!storeId,
  });
  const [sel, setSel] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (p = pin) => {
    if (!sel || p.length < 4) return;
    setBusy(true);
    setErr(null);
    try {
      await pinLogin(sel, p);
      navigate("/");
    } catch (e) {
      setErr(e);
      setPin("");
    } finally {
      setBusy(false);
    }
  };
  const press = (k: string) => {
    if (k === "<") return setPin(pin.slice(0, -1));
    if (pin.length < 8) setPin(pin + k);
  };

  if (!storeId) {
    return (
      <div className="pt-safe pb-safe flex min-h-[100dvh] items-center justify-center p-4 text-center">
        <div className="max-w-sm rounded-3xl bg-white p-6">
          <p className="mb-4 text-sm text-slate-600">Este aparelho ainda não está vinculado a uma loja. Entre uma vez com e-mail e senha.</p>
          <Link to="/login" className="font-medium text-brand-700 underline">Ir para o login</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="leafy leafy-dim pt-safe pb-safe min-h-[100dvh]">
    <div className="flex min-h-[100dvh] items-center justify-center p-4">
      <div className="w-full max-w-md py-2">
        <h1 className="display text-4xl sm:text-6xl">Quem está no caixa?</h1>
        <p className="mb-4 mt-2 text-sm text-white/80 sm:mb-5 sm:mt-3">Escolha seu nome e digite o PIN.</p>
        <div className="glass p-4 sm:p-5">
          <h2 className="sr-only">Identificação do operador</h2>
          {users.isLoading ? <Spinner /> : (
            <div className="mb-4 grid grid-cols-2 gap-2">
              {users.data?.map((u) => (
                <button key={u.id} onClick={() => { setSel(u.id); setPin(""); setErr(null); }} aria-pressed={sel === u.id}
                  className={`press min-h-[52px] rounded-2xl border px-4 py-2 text-left text-sm transition ${sel === u.id ? "border-white bg-white text-ink" : "border-white/20 bg-white/5 text-white hover:bg-white/15"}`}>
                  <div className="font-semibold">{u.name}</div>
                  <div className={`text-xs ${sel === u.id ? "text-slate-600" : "text-white/70"}`}>{roleLabel[u.role]}</div>
                </button>
              ))}
            </div>
          )}
          {sel && (
            <>
              <div className="mb-4 flex justify-center gap-3" role="img" aria-label={`PIN digitado: ${pin.length} dígitos`}>
                {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
                  <span key={i} className={`h-3.5 w-3.5 rounded-full ${i < pin.length ? "bg-white" : "bg-white/25"}`} />
                ))}
              </div>
              <div className="mx-auto grid max-w-[18rem] grid-cols-3 gap-3 sm:max-w-none">
                {["1", "2", "3", "4", "5", "6", "7", "8", "9", "<", "0", "ok"].map((k) => (
                  <button key={k} disabled={busy} aria-label={k === "<" ? "Apagar" : undefined}
                    onClick={() => (k === "ok" ? submit() : press(k))}
                    className={`press flex aspect-square min-h-[64px] w-full max-w-[88px] items-center justify-center justify-self-center rounded-full text-2xl font-semibold transition disabled:opacity-60 ${k === "ok" ? "bg-white text-base text-ink hover:bg-brand-50" : "lg-dark"}`}>
                    {k === "<" ? <Delete className="h-5 w-5" /> : k === "ok" ? "Entrar" : k}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="mt-3"><ErrorBox error={err} /></div>
        </div>
        <div className="mt-4 flex items-center justify-between text-sm">
          <Link to="/login" className="flex min-h-[44px] items-center font-medium text-white underline-offset-4 hover:underline">Entrar com e-mail</Link>
          <Button variant="glass-dark" onClick={() => navigate(-1)}>Voltar</Button>
        </div>
      </div>
    </div>
    </div>
  );
}
