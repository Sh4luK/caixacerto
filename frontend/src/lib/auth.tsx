import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { get, post, setUnauthorizedHandler, storage } from "./api";
import type { Role, Store, Unit, User } from "./types";

interface AuthState {
  user: User | null;
  store: Store | null;
  units: Unit[];
  unit: Unit | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  pinLogin: (storeId: string, pin: string, unitId: string | null) => Promise<void>;
  signup: (data: { store_name: string; owner_name: string; email: string; password: string }) => Promise<void>;
  logout: () => void;
  setUnit: (id: string) => void;
  reload: () => Promise<void>;
  can: (area: Area) => boolean;
}

export type Area =
  | "dashboard" | "pdv" | "caixa" | "clientes" | "vendas" | "pedidos"
  | "produtos" | "estoque" | "compras" | "transferencias" | "relatorios" | "assessora" | "ajustes";

const ACCESS: Record<Area, Role[]> = {
  dashboard: ["admin", "gerente", "operador"],
  pdv: ["admin", "gerente", "operador"],
  caixa: ["admin", "gerente", "operador"],
  clientes: ["admin", "gerente", "operador"],
  vendas: ["admin", "gerente", "operador"],
  pedidos: ["admin", "gerente", "operador"],
  produtos: ["admin", "gerente"],
  estoque: ["admin", "gerente"],
  compras: ["admin", "gerente"],
  transferencias: ["admin", "gerente"],
  relatorios: ["admin", "gerente"],
  assessora: ["admin", "gerente"],
  ajustes: ["admin"],
};

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [store, setStore] = useState<Store | null>(null);
  const [units, setUnits] = useState<Unit[]>([]);
  const [unitId, setUnitId] = useState<string | null>(storage.unit);
  const [loading, setLoading] = useState(true);

  const logout = useCallback(() => {
    storage.token = null;
    setUser(null);
    setStore(null);
    qc.clear();
  }, [qc]);

  const reload = useCallback(async () => {
    if (!storage.token) { setLoading(false); return; }
    try {
      const u = await get<User>("/auth/me");
      const [s, us] = await Promise.all([get<Store>("/store"), get<Unit[]>("/units")]);
      setUser(u);
      setStore(s);
      setUnits(us);
      storage.storeId = s.id;
      const active = us.filter((x) => x.active);
      let chosen = u.unit_id ?? storage.unit;
      if (!chosen || !active.some((x) => x.id === chosen)) chosen = (active.find((x) => x.kind === "loja") ?? active[0])?.id ?? null;
      storage.unit = chosen;
      setUnitId(chosen);
    } catch {
      logout();
    } finally {
      setLoading(false);
    }
  }, [logout]);

  useEffect(() => { setUnauthorizedHandler(logout); reload(); }, [reload, logout]);

  const afterToken = async (token: string) => {
    storage.token = token;
    qc.clear();
    setLoading(true);
    await reload();
  };

  const value = useMemo<AuthState>(() => ({
    user, store, units, loading,
    unit: units.find((u) => u.id === unitId) ?? null,
    login: async (email, password) => afterToken((await post<{ access_token: string }>("/auth/login", { email, password })).access_token),
    pinLogin: async (storeId, pin, unitId) => {
      const { access_token } = await post<{ access_token: string }>("/auth/pin", { store_id: storeId, pin, unit_id: unitId });
      if (unitId) storage.unit = unitId;
      await afterToken(access_token);
    },
    signup: async (data) => afterToken((await post<{ access_token: string }>("/auth/signup", data)).access_token),
    logout,
    setUnit: (id) => { storage.unit = id; setUnitId(id); qc.invalidateQueries(); },
    reload,
    can: (area) => !!user && ACCESS[area].includes(user.role),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [user, store, units, unitId, loading, logout, reload, qc]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth fora do AuthProvider");
  return c;
}
