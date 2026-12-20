import clsx from "clsx";
import {
  ArrowLeftRight, BarChart3, Boxes, ChevronDown, CircleDollarSign, ClipboardList, Home, LayoutGrid, Leaf, LogOut, MapPin, Package, Receipt, Settings,
  ShoppingCart, Sparkles, Truck, UserCog, Users, X,
} from "lucide-react";
import { useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { type Area, useAuth } from "../lib/auth";
import { roleLabel } from "../lib/format";

type NavItem = { to: string; label: string; short?: string; icon: typeof Home; area: Area };
const NAV: NavItem[] = [
  { to: "/", label: "Início", icon: Home, area: "dashboard" },
  { to: "/assessora", label: "AssessorIA", icon: Sparkles, area: "assessora" },
  { to: "/pdv", label: "Vender", icon: ShoppingCart, area: "pdv" },
  { to: "/caixa", label: "Caixa", icon: CircleDollarSign, area: "caixa" },
  { to: "/vendas", label: "Vendas", icon: Receipt, area: "vendas" },
  { to: "/pedidos", label: "Pedidos e boletos", short: "Pedidos", icon: ClipboardList, area: "pedidos" },
  { to: "/clientes", label: "Clientes e fiado", short: "Clientes", icon: Users, area: "clientes" },
  { to: "/produtos", label: "Produtos", icon: Package, area: "produtos" },
  { to: "/estoque", label: "Estoque", icon: Boxes, area: "estoque" },
  { to: "/compras", label: "Fornecedores e compras", short: "Compras", icon: Truck, area: "compras" },
  { to: "/transferencias", label: "Unidades e transferências", short: "Unidades", icon: ArrowLeftRight, area: "transferencias" },
  { to: "/relatorios", label: "Relatórios", icon: BarChart3, area: "relatorios" },
  { to: "/ajustes", label: "Ajustes", icon: Settings, area: "ajustes" },
];
/** Ordem de prioridade das abas do celular (as permitidas para o cargo). */
const TAB_PRIORITY = ["/", "/caixa", "/clientes", "/vendas", "/produtos", "/estoque", "/assessora"];

export default function Layout() {
  const { user, store, units, unit, setUnit, logout, can } = useAuth();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const active = units.filter((u) => u.active);

  const nav = (
    <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-4 py-2">
      {NAV.filter((n) => can(n.area)).map((n) => (
        <NavLink key={n.to} to={n.to} end={n.to === "/"} onClick={() => setOpen(false)}
          className={({ isActive }) => clsx("flex items-center gap-3 rounded-full px-4 py-2.5 text-sm font-medium transition",
            isActive ? "bg-white text-ink shadow-sm" : "text-white/75 hover:bg-white/10 hover:text-white",
            n.area === "assessora" && !isActive && "text-brand-200")}>
          <n.icon className="h-4 w-4 shrink-0" />
          {n.label}
        </NavLink>
      ))}
    </nav>
  );

  const footer = (
    <div className="p-4">
      <div className="glass rounded-3xl p-3">
        <div className="mb-2 flex items-center gap-3 px-1">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-sm font-semibold">
            {user?.name.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{user?.name}</div>
            <div className="text-xs text-white/60">{user && roleLabel[user.role]}</div>
          </div>
        </div>
        <div className="flex gap-1.5">
          <button onClick={() => navigate("/terminal")} className="flex flex-1 items-center justify-center gap-1.5 rounded-full border border-white/20 px-2 py-1.5 text-xs text-white/85 hover:bg-white/10">
            <UserCog className="h-3.5 w-3.5" /> Trocar operador
          </button>
          <button onClick={logout} className="flex items-center justify-center gap-1.5 rounded-full border border-white/20 px-3 py-1.5 text-xs text-white/85 hover:bg-white/10" title="Sair">
            <LogOut className="h-3.5 w-3.5" /> Sair
          </button>
        </div>
      </div>
    </div>
  );

  const brand = (
    <div className="flex items-center gap-3 px-6 pb-4 pt-6">
      <div className="flex h-10 w-10 items-center justify-center rounded-full border border-white/30 bg-white/10">
        <Leaf className="h-5 w-5" />
      </div>
      <div className="min-w-0">
        <div className="font-display text-lg font-bold leading-none tracking-tight">Caixa Certo</div>
        <div className="mt-1 truncate text-xs text-white/60">{store?.name}</div>
      </div>
    </div>
  );

  // Barra de abas do celular: "Vender" no centro, em destaque; o resto vai para "Mais".
  const allowed = NAV.filter((n) => can(n.area));
  const pdv = allowed.find((n) => n.to === "/pdv");
  const side = TAB_PRIORITY.map((to) => allowed.find((n) => n.to === to)).filter((n): n is NavItem => !!n && n.to !== "/pdv").slice(0, pdv ? 3 : 4);
  const tabTos = new Set([...side.map((n) => n.to), ...(pdv ? [pdv.to] : [])]);
  const isTab = (path: string) => [...tabTos].some((to) => (to === "/" ? path === "/" : path.startsWith(to)));
  const moreActive = !isTab(location.pathname);

  const tab = (n: NavItem) => (
    <NavLink key={n.to} to={n.to} end={n.to === "/"}
      className={({ isActive }) => clsx("press flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-full py-1.5 text-[10.5px] font-medium",
        isActive ? "text-ink" : "text-slate-500")}>
      {({ isActive }) => (
        <>
          <span className={clsx("flex h-8 w-12 items-center justify-center rounded-full transition", isActive && "bg-ink text-white")}>
            <n.icon className="h-[18px] w-[18px]" />
          </span>
          <span className="max-w-full truncate">{n.short ?? n.label}</span>
        </>
      )}
    </NavLink>
  );

  return (
    <div className="flex min-h-[100dvh] bg-canvas">
      <div className="no-print sticky top-0 hidden h-screen shrink-0 p-3 pr-0 lg:block">
        <aside className="leafy leafy-dim flex h-full w-64 flex-col rounded-4xl">
          {brand}{nav}{footer}
        </aside>
      </div>

      {/* Celular: menu "Mais" em folha inferior sobre a folhagem */}
      {open && (
        <div className="animate-fade fixed inset-0 z-50 flex items-end bg-brand-950/45 backdrop-blur-[3px] lg:hidden" onClick={() => setOpen(false)}>
          <div className="animate-sheet leafy leafy-dim flex max-h-[88dvh] w-full flex-col rounded-t-[2rem]" onClick={(e) => e.stopPropagation()}
            role="dialog" aria-modal="true" aria-label="Menu">
            <div className="flex justify-center pt-2.5" aria-hidden><span className="h-1.5 w-10 rounded-full bg-white/30" /></div>
            <div className="flex items-center justify-between pr-5">{brand}
              <button onClick={() => setOpen(false)} aria-label="Fechar menu" className="press lg-dark flex h-10 w-10 items-center justify-center rounded-full"><X className="h-4 w-4" /></button>
            </div>
            <nav className="grid grid-cols-3 gap-2.5 overflow-y-auto px-5 pb-2">
              {allowed.map((n) => (
                <NavLink key={n.to} to={n.to} end={n.to === "/"} onClick={() => setOpen(false)}
                  className={({ isActive }) => clsx("press flex aspect-[1/0.9] flex-col justify-between rounded-3xl p-3 text-[13px] font-medium leading-tight",
                    isActive ? "bg-white text-ink" : "lg-dark")}>
                  <n.icon className="h-5 w-5" />
                  <span>{n.short ?? n.label}</span>
                </NavLink>
              ))}
            </nav>
            <div className="pb-safe">{footer}</div>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print pt-safe sticky top-0 z-30 bg-canvas/70 backdrop-blur-xl backdrop-saturate-150 lg:bg-canvas/85">
          <div className="flex items-center gap-2 px-4 py-2.5 sm:gap-3 sm:px-8 sm:py-3">
            <div className="lg-ink flex h-10 w-10 shrink-0 items-center justify-center rounded-full lg:hidden" aria-hidden><Leaf className="h-[18px] w-[18px]" /></div>
            <div className="relative min-w-0">
              <MapPin className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-brand-700" />
              <select value={unit?.id ?? ""} onChange={(e) => setUnit(e.target.value)} disabled={!!user?.unit_id}
                className="lg h-10 max-w-[56vw] appearance-none truncate rounded-full py-2 pl-10 pr-9 text-sm font-medium text-ink outline-none transition focus:ring-4 focus:ring-brand-100 disabled:opacity-100 sm:max-w-none" aria-label="Unidade ativa">
                {active.map((u) => <option key={u.id} value={u.id}>{u.name}{u.kind === "cd" ? " (CD)" : ""}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            </div>
            <button onClick={() => setOpen(true)} className="press lg ml-auto flex h-10 items-center gap-2 rounded-full py-1 pl-1 pr-1 text-sm lg:pointer-events-none lg:pr-4"
              aria-label="Abrir menu da conta">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-900 text-xs font-semibold text-white">{user?.name.charAt(0).toUpperCase()}</span>
              <span className="hidden font-medium lg:inline">{user?.name}</span>
            </button>
          </div>
        </header>
        <main className="pb-tabbar mx-auto w-full max-w-7xl flex-1 px-4 pt-3 sm:px-8 sm:pt-4 lg:pb-10"><Outlet /></main>
      </div>

      {/* Celular: barra de abas flutuante em vidro líquido */}
      <nav className="no-print lg fixed inset-x-3 z-40 flex items-center gap-1 rounded-full px-1.5 py-1 lg:hidden"
        style={{ bottom: "max(0.75rem, env(safe-area-inset-bottom))" }} aria-label="Navegação principal">
        {side.slice(0, 2).map(tab)}
        {pdv && (
          <NavLink to="/pdv" aria-label="Vender"
            className={({ isActive }) => clsx("press lg-ink -my-3 flex h-[60px] w-[60px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-full text-[10px] font-semibold",
              isActive && "ring-4 ring-brand-200/70")}>
            <ShoppingCart className="h-5 w-5" />
            Vender
          </NavLink>
        )}
        {side.slice(2).map(tab)}
        <button onClick={() => setOpen(true)}
          className={clsx("press flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-full py-1.5 text-[10.5px] font-medium", moreActive ? "text-ink" : "text-slate-500")}>
          <span className={clsx("flex h-8 w-12 items-center justify-center rounded-full", moreActive && "bg-ink text-white")}><LayoutGrid className="h-[18px] w-[18px]" /></span>
          Mais
        </button>
      </nav>
    </div>
  );
}
