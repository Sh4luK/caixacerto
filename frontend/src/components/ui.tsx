import clsx from "clsx";
import { ArrowUpRight, ChevronDown, Loader2, X } from "lucide-react";
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";

/* ------------------------------------------------------------------ *
 * Linguagem visual
 * - Fundo papel quente (bg-canvas), tinta quase preta (text-ink).
 * - Superfícies de destaque: verde floresta com folhagem (.leafy) e
 *   vidro fosco por cima (.glass).
 * - Tudo arredondado: cards rounded-3xl, botões e chips em pílula.
 * - Títulos enormes, pesados e apertados (.display).
 * ------------------------------------------------------------------ */

/** glass = vidro líquido claro (sobre o fundo/conteúdo); glass-dark = sobre folhagem escura. */
type Variant = "primary" | "secondary" | "danger" | "ghost" | "light" | "glass" | "glass-dark";

export function Button({ variant = "primary", loading, className, children, disabled, size = "md", ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean; size?: "sm" | "md" | "lg" }) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={clsx(
        "press inline-flex select-none items-center justify-center gap-2 rounded-full font-medium transition disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" && "min-h-[36px] px-3.5 py-1.5 text-xs",
        size === "md" && "min-h-[44px] px-5 py-2.5 text-sm",
        size === "lg" && "min-h-[52px] px-7 py-3.5 text-base",
        variant === "primary" && "lg-ink hover:brightness-110",
        variant === "secondary" && "border border-ink/20 bg-transparent text-ink hover:border-ink/50 hover:bg-white/60",
        variant === "danger" && "bg-red-600 text-white hover:bg-red-700",
        variant === "ghost" && "text-slate-600 hover:bg-ink/5 hover:text-ink",
        variant === "light" && "bg-white text-ink hover:bg-brand-50",
        variant === "glass" && "lg text-ink hover:brightness-105",
        variant === "glass-dark" && "lg-dark hover:brightness-110",
        className,
      )}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

/** Botão redondo com seta (o "→" preto dos cards da referência). */
export function RoundButton({ className, tone = "dark", icon, label, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "dark" | "light" | "outline" | "glass" | "glass-dark"; icon?: ReactNode; label: string }) {
  return (
    <button {...rest} aria-label={label} title={label}
      className={clsx("press inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition disabled:opacity-50",
        tone === "dark" && "lg-ink",
        tone === "light" && "bg-white text-ink",
        tone === "outline" && "border border-current text-current",
        tone === "glass" && "lg text-ink",
        tone === "glass-dark" && "lg-dark",
        className)}>
      {icon ?? <ArrowUpRight className="h-4 w-4" />}
    </button>
  );
}

export function Card({ title, actions, children, className, padded = true, tone = "light" }:
  { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; padded?: boolean; tone?: "light" | "dark" }) {
  const dark = tone === "dark";
  return (
    <section className={clsx("rounded-3xl", dark ? "leafy leafy-dim" : "bg-white", className)}>
      {(title || actions) && (
        <header className={clsx("flex items-center justify-between gap-3 px-5 pb-1 pt-5", padded ? "" : "pb-4")}>
          <h2 className={clsx("font-display text-lg font-semibold tracking-tight", dark ? "text-white" : "text-ink")}>{title}</h2>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
      )}
      <div className={clsx(padded && "p-5", padded && (title || actions) && "pt-3")}>{children}</div>
    </section>
  );
}

/** Painel verde com folhagem para heróis e destaques. */
export function LeafPanel({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={clsx("leafy leafy-dim rounded-4xl p-5 sm:p-8", className)}>{children}</section>;
}

export function PageHeader({ title, subtitle, actions, eyebrow }:
  { title: string; subtitle?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 sm:mb-8">
      <div className="min-w-0">
        {eyebrow && <div className="mb-2 text-sm font-medium text-brand-700">{eyebrow}</div>}
        <h1 className="display text-[2.5rem] text-ink sm:text-5xl">{title}</h1>
      </div>
      {(subtitle || actions) && (
        <div className="flex max-w-md flex-col items-start gap-3 sm:items-end">
          {subtitle && <p className="text-sm leading-snug text-slate-600 sm:text-right">{subtitle}</p>}
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
    </div>
  );
}

export function Stat({ label, value, hint, tone, dark }:
  { label: string; value: ReactNode; hint?: ReactNode; tone?: "up" | "down" | null; dark?: boolean }) {
  return (
    <div className={clsx("min-w-0 rounded-3xl p-4 sm:p-5", dark ? "leafy leafy-dim" : "bg-white")}>
      <div className={clsx("text-xs font-medium", dark ? "text-white/70" : "text-slate-500")}>{label}</div>
      <div className={clsx("mt-2 font-display text-[1.375rem] font-bold leading-tight tabular-nums tracking-tight min-[400px]:text-2xl sm:text-3xl", dark ? "text-white" : "text-ink")}>{value}</div>
      {hint && (
        <div className={clsx("mt-1.5 text-xs",
          tone === "up" ? (dark ? "text-brand-200" : "text-brand-600")
            : tone === "down" ? (dark ? "text-red-300" : "text-red-600")
              : dark ? "text-white/60" : "text-slate-500")}>{hint}</div>
      )}
    </div>
  );
}

export function Badge({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "green" | "red" | "amber" | "blue" }) {
  return (
    <span className={clsx("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium",
      tone === "slate" && "bg-ink/5 text-slate-700",
      tone === "green" && "bg-brand-100 text-brand-800",
      tone === "red" && "bg-red-50 text-red-700",
      tone === "amber" && "bg-amber-50 text-amber-800",
      tone === "blue" && "bg-sky-50 text-sky-800",
    )}>{children}</span>
  );
}

export function Modal({ open, onClose, title, children, footer, wide }:
  { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    // trava a rolagem da página atrás da folha
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", h); document.body.style.overflow = prev; };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="animate-fade fixed inset-0 z-50 flex items-end justify-center bg-brand-950/45 p-0 backdrop-blur-[3px] sm:items-center sm:p-4" onMouseDown={onClose}>
      {/* No celular: folha que sobe de baixo, com alça, ocupando até 94% da altura. */}
      <div className={clsx("animate-sheet flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-[2rem] bg-canvas shadow-2xl sm:max-h-[90vh] sm:rounded-4xl", wide ? "sm:max-w-3xl" : "sm:max-w-lg")}
        onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="flex justify-center pt-2.5 sm:hidden" aria-hidden><span className="h-1.5 w-10 rounded-full bg-ink/20" /></div>
        <header className="flex shrink-0 items-center justify-between gap-3 px-5 pb-2 pt-3 sm:px-6 sm:pt-5">
          <h3 className="font-display text-xl font-bold tracking-tight">{title}</h3>
          <button onClick={onClose} className="press lg flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink" aria-label="Fechar"><X className="h-4 w-4" /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-3 sm:px-6">{children}</div>
        {footer && (
          <footer className="flex shrink-0 flex-col-reverse gap-2 border-t border-ink/5 px-5 pt-3 sm:flex-row sm:justify-end sm:border-0 sm:px-6 sm:pb-5 sm:pt-2 [&>*]:w-full sm:[&>*]:w-auto"
            style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}>{footer}</footer>
        )}
      </div>
    </div>
  );
}

/**
 * Barra de ação fixa. No celular flutua (vidro líquido) logo acima da barra de abas;
 * no desktop vira uma linha normal. Use para a ação principal da tela.
 * A página já tem espaço no fim (pb-tabbar no <main>), mas se a barra ficar
 * sobre conteúdo final, adicione <div className="h-20 lg:hidden" /> ao fim da página.
 */
export function ActionBar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={clsx("above-tabbar fixed inset-x-3 z-30 lg:static lg:inset-auto lg:z-auto", className)}>
      <div className="lg flex items-center gap-2 rounded-full p-1.5 lg:bg-none lg:p-0 lg:shadow-none lg:backdrop-blur-none lg:before:hidden">
        {children}
      </div>
    </div>
  );
}

/**
 * Linha de lista em cartão para o celular (substitui uma linha de tabela).
 * Padrão: tabela em `hidden sm:block`, lista de ListItem em `sm:hidden`.
 */
export function ListItem({ title, subtitle, meta, right, onClick, className, actions }:
  { title: ReactNode; subtitle?: ReactNode; meta?: ReactNode; right?: ReactNode; onClick?: () => void; className?: string;
    /** Botões/links da linha. Ficam FORA do botão da linha (nunca aninhe controles). */
    actions?: ReactNode }) {
  const body = (
    <>
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold text-ink">{title}</div>
        {subtitle && <div className="mt-0.5 truncate text-xs text-slate-500">{subtitle}</div>}
        {meta && <div className="mt-1.5 flex flex-wrap items-center gap-1.5">{meta}</div>}
      </div>
      {right && <div className="shrink-0 text-right">{right}</div>}
    </>
  );
  const cls = clsx("flex w-full items-center gap-3 px-4 py-3.5 text-left", actions && "pb-2", className);
  const row = onClick
    ? <button type="button" onClick={onClick} className={clsx(cls, "press active:bg-canvas")}>{body}</button>
    : <div className={cls}>{body}</div>;
  if (!actions) return row;
  return <div>{row}<div className="flex flex-wrap justify-end gap-2 px-4 pb-3.5">{actions}</div></div>;
}

/** Contêiner de ListItem: cartão branco com divisórias. */
export function List({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx("divide-y divide-slate-100 overflow-hidden rounded-3xl bg-white", className)}>{children}</div>;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="py-12 text-center text-sm text-slate-500">{children}</div>;
}

export function Spinner() {
  return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-brand-600" /></div>;
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">{error instanceof Error ? error.message : String(error)}</div>;
}

export function Table({ children }: { children: ReactNode }) {
  return <div className="overflow-x-auto"><table className="min-w-full divide-y divide-slate-100">{children}</table></div>;
}

/** Abas em pílula: a ativa é preta preenchida, as demais contornadas. */
export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: ReactNode }[] }) {
  return (
    <div className="no-scrollbar -mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
          className={clsx("chip press min-h-[40px]", value === t.id && "chip-active")}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** Item de acordeão (estilo FAQ): título grande, ícone redondo contornado. */
export function Accordion({ title, children, defaultOpen = false, aside }:
  { title: ReactNode; children: ReactNode; defaultOpen?: boolean; aside?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-3xl border border-ink/15 bg-transparent">
      <button onClick={() => setOpen(!open)} aria-expanded={open}
        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left">
        <span className="font-display text-base font-semibold tracking-tight sm:text-lg">{title}</span>
        <span className="flex items-center gap-3">
          {aside}
          <span className={clsx("flex h-8 w-8 items-center justify-center rounded-full border border-ink/40 transition", open && "rotate-180 bg-ink text-white")}>
            <ChevronDown className="h-4 w-4" />
          </span>
        </span>
      </button>
      {open && <div className="px-5 pb-5 text-sm leading-relaxed text-slate-700">{children}</div>}
    </div>
  );
}

export const severityTone = { alta: "red", media: "amber", baixa: "blue" } as const;
export const severityLabel = { alta: "Urgente", media: "Importante", baixa: "Oportunidade" } as const;
