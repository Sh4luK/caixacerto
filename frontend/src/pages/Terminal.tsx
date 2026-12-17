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
      <div className="flex min-h-screen items-center justify-center p-4 text-center">
        <div>
          <p className="mb-3 text-sm text-slate-600">Este aparelho ainda não está vinculado a uma loja. Entre uma vez com e-mail e senha.</p>
          <Link to="/login" className="text-brand-700 underline">Ir para o login</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="mb-1 text-lg font-semibold">Identificação do operador</h1>
        <p className="mb-4 text-sm text-slate-500">Escolha seu nome e digite o PIN.</p>
        {users.isLoading ? <Spinner /> : (
          <div className="mb-4 grid grid-cols-2 gap-2">
            {users.data?.map((u) => (
              <button key={u.id} onClick={() => { setSel(u.id); setPin(""); setErr(null); }}
                className={`rounded-lg border px-3 py-2 text-left text-sm ${sel === u.id ? "border-brand-600 bg-brand-50" : "border-slate-200 hover:bg-slate-50"}`}>
                <div className="font-medium">{u.name}</div>
                <div className="text-xs text-slate-500">{roleLabel[u.role]}</div>
              </button>
            ))}
          </div>
        )}
        {sel && (
          <>
            <div className="mb-3 flex justify-center gap-2" aria-label="PIN digitado">
              {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
                <span key={i} className={`h-3 w-3 rounded-full ${i < pin.length ? "bg-slate-800" : "bg-slate-200"}`} />
              ))}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9", "<", "0", "ok"].map((k) => (
                <button key={k} disabled={busy} aria-label={k === "<" ? "Apagar" : undefined}
                  onClick={() => (k === "ok" ? submit() : press(k))}
                  className={`flex h-14 items-center justify-center rounded-xl text-lg font-semibold ${k === "ok" ? "bg-brand-700 text-white" : "bg-slate-100 hover:bg-slate-200"}`}>
                  {k === "<" ? <Delete className="h-5 w-5" /> : k === "ok" ? "Entrar" : k}
                </button>
              ))}
            </div>
          </>
        )}
        <div className="mt-3"><ErrorBox error={err} /></div>
        <div className="mt-4 flex justify-between text-sm">
          <Link to="/login" className="text-slate-600 hover:underline">Entrar com e-mail</Link>
          <Button variant="ghost" onClick={() => navigate(-1)}>Voltar</Button>
        </div>
      </div>
    </div>
  );
}
