import { useQuery } from "@tanstack/react-query";
import { Delete } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AuthLayout from "../components/AuthLayout";
import { ApiError, get, storage } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { Unit } from "../lib/types";

const MAX = 6;

export default function Terminal() {
  const { pinLogin } = useAuth();
  const navigate = useNavigate();
  const storeId = storage.storeId;
  const info = useQuery({
    queryKey: ["terminal", storeId],
    queryFn: () => get<{ store_name: string; units: Unit[] }>(`/auth/terminal/${storeId}`),
    enabled: !!storeId,
    retry: false,
  });
  const units = info.data?.units ?? [];
  const [unitSel, setUnitSel] = useState<string | null>(null);
  const last = storage.unit;
  const unitId = unitSel && units.some((u) => u.id === unitSel) ? unitSel : units.find((u) => u.id === last)?.id ?? units[0]?.id ?? null;
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const live = useRef({ pin, unitId, units: units.length });
  live.current = { pin, unitId, units: units.length };

  const submit = async () => {
    const { pin: p, unitId: u, units: n } = live.current;
    if (busyRef.current || p.length < 4 || !storeId) return;
    busyRef.current = true;
    setBusy(true);
    setErr("");
    try {
      await pinLogin(storeId, p, n > 1 ? u : null);
      navigate("/");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Erro inesperado");
      setPin("");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const press = (k: string) => setPin((p) => (k === "<" ? p.slice(0, -1) : p.length < MAX ? p + k : p));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.ctrlKey || e.metaKey || e.altKey || t?.tagName === "SELECT") return;
      if (/^[0-9]$/.test(e.key)) { if (!busyRef.current) press(e.key); }
      else if (e.key === "Backspace") { if (!busyRef.current) press("<"); }
      else if (e.key === "Enter" && t?.tagName !== "BUTTON" && t?.tagName !== "A") { e.preventDefault(); submit(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId]);

  const unlinked = !storeId || (info.error instanceof ApiError && info.error.status === 404);
  if (unlinked) {
    return (
      <AuthLayout>
        <h1 className="auth-title text-3xl sm:text-4xl">Terminal de funcionários</h1>
        <p className="mb-5 mt-3 text-sm text-slate-600">Este aparelho ainda não está vinculado a uma loja. O dono precisa entrar uma vez com e-mail e senha neste aparelho.</p>
        <Link to="/login" className="auth-btn w-full">Entrar com e-mail</Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <h1 className="auth-title text-3xl sm:text-4xl">Terminal de funcionários</h1>
      <p className="mb-5 mt-1 text-sm text-slate-600">{info.data?.store_name ?? (info.isLoading ? "Carregando…" : "")}</p>

      {info.isError && <div role="alert" className="mb-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">{(info.error as Error).message}</div>}

      {units.length > 1 && (
        <div className="mb-5">
          <label htmlFor="unit" className="auth-label">Unidade</label>
          <select id="unit" className="auth-input" value={unitId ?? ""} onChange={(e) => setUnitSel(e.target.value)}>
            {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
      )}

      <p className="auth-label text-center" id="pin-label">Digite seu PIN (4 a 6 dígitos)</p>
      <div className="mb-5 flex justify-center gap-3" role="img" aria-labelledby="pin-label" aria-describedby="pin-count">
        {Array.from({ length: MAX }).map((_, i) => <span key={i} className={`h-3.5 w-3.5 rounded-full ${i < pin.length ? "bg-brand-700" : "bg-slate-300"}`} />)}
      </div>
      <span id="pin-count" className="sr-only" aria-live="polite">{pin.length} dígitos digitados</span>

      <div role="alert" className="min-h-[1.25rem] text-center text-sm font-medium text-red-600">{err}</div>

      <div className="mx-auto mt-2 grid max-w-[18rem] grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "<"].map((k) => k === "" ? <span key="gap" /> : (
          <button key={k} type="button" disabled={busy} aria-label={k === "<" ? "Apagar" : undefined} onClick={() => press(k)} onMouseDown={(e) => e.preventDefault() /* Enter continua confirmando */}
            className="flex min-h-[64px] items-center justify-center rounded-full border border-slate-300 bg-white text-2xl font-semibold text-slate-900 transition hover:bg-brand-50 active:bg-brand-100 disabled:opacity-60">
            {k === "<" ? <Delete className="h-5 w-5" /> : k}
          </button>
        ))}
      </div>

      <button type="button" className="auth-btn mt-6 w-full" disabled={busy || pin.length < 4 || info.isLoading || !unitId} onClick={submit}>{busy ? "Entrando…" : "Entrar"}</button>
      <div className="mt-3 text-center"><Link to="/login" className="auth-link">Entrar com e-mail</Link></div>
    </AuthLayout>
  );
}
