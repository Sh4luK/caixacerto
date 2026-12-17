import clsx from "clsx";
import {
  ArrowLeftRight, BarChart3, Boxes, ChevronDown, CircleDollarSign, Home, LogOut, Menu, Package, Receipt, Settings,
  ShoppingCart, Sparkles, Truck, UserCog, Users, X,
} from "lucide-react";
import { useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { type Area, useAuth } from "../lib/auth";
import { roleLabel } from "../lib/format";

const NAV: { to: string; label: string; icon: typeof Home; area: Area }[] = [
  { to: "/", label: "Início", icon: Home, area: "dashboard" },
  { to: "/assessora", label: "Assessora", icon: Sparkles, area: "assessora" },
  { to: "/pdv", label: "Vender", icon: ShoppingCart, area: "pdv" },
  { to: "/caixa", label: "Caixa", icon: CircleDollarSign, area: "caixa" },
  { to: "/vendas", label: "Vendas", icon: Receipt, area: "vendas" },
  { to: "/clientes", label: "Clientes e fiado", icon: Users, area: "clientes" },
  { to: "/produtos", label: "Produtos", icon: Package, area: "produtos" },
  { to: "/estoque", label: "Estoque", icon: Boxes, area: "estoque" },
  { to: "/compras", label: "Fornecedores e compras", icon: Truck, area: "compras" },
  { to: "/transferencias", label: "Unidades e transferências", icon: ArrowLeftRight, area: "transferencias" },
  { to: "/relatorios", label: "Relatórios", icon: BarChart3, area: "relatorios" },
  { to: "/ajustes", label: "Ajustes", icon: Settings, area: "ajustes" },
];

export default function Layout() {
  const { user, store, units, unit, setUnit, logout, can } = useAuth();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const active = units.filter((u) => u.active);

  const nav = (
    <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-3 py-3">
      {NAV.filter((n) => can(n.area)).map((n) => (
        <NavLink key={n.to} to={n.to} end={n.to === "/"} onClick={() => setOpen(false)}
          className={({ isActive }) => clsx("flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition",
            isActive ? "bg-brand-50 text-brand-800" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
            n.area === "assessora" && !isActive && "text-violet-700")}>
          <n.icon className="h-4 w-4 shrink-0" />
          {n.label}
        </NavLink>
      ))}
    </nav>
  );

  const footer = (
    <div className="border-t border-slate-200 p-3">
      <div className="mb-2 px-2">
        <div className="truncate text-sm font-medium">{user?.name}</div>
        <div className="text-xs text-slate-500">{user && roleLabel[user.role]}</div>
      </div>
      <div className="flex gap-1">
        <button onClick={() => navigate("/terminal")} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-100">
          <UserCog className="h-3.5 w-3.5" /> Trocar operador
        </button>
        <button onClick={logout} className="flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-100" title="Sair">
          <LogOut className="h-3.5 w-3.5" /> Sair
        </button>
      </div>
    </div>
  );

  const brand = (
    <div className="flex items-center gap-2 px-5 py-4">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-700 text-sm font-bold text-white">CC</div>
      <div className="min-w-0">
        <div className="text-sm font-semibold leading-tight">Caixa Certo</div>
        <div className="truncate text-xs text-slate-500">{store?.name}</div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen">
      <aside className="no-print sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        {brand}{nav}{footer}
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden" onClick={() => setOpen(false)}>
          <aside className="flex h-full w-72 flex-col bg-white" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between pr-3">{brand}<button onClick={() => setOpen(false)} aria-label="Fechar menu"><X className="h-5 w-5" /></button></div>
            {nav}{footer}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white/90 px-4 py-2.5 backdrop-blur">
          <button className="lg:hidden" onClick={() => setOpen(true)} aria-label="Abrir menu"><Menu className="h-5 w-5" /></button>
          <div className="relative">
            <select value={unit?.id ?? ""} onChange={(e) => setUnit(e.target.value)} disabled={!!user?.unit_id}
              className="appearance-none rounded-lg border border-slate-300 bg-white py-1.5 pl-3 pr-8 text-sm font-medium disabled:bg-slate-50" aria-label="Unidade ativa">
              {active.map((u) => <option key={u.id} value={u.id}>{u.name}{u.kind === "cd" ? " (CD)" : ""}</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 top-2 h-4 w-4 text-slate-400" />
          </div>
          <div className="ml-auto text-xs text-slate-500">{user?.name}</div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6"><Outlet /></main>
      </div>
    </div>
  );
}
