import { ShieldCheck, Smartphone, Zap } from "lucide-react";
import type { ReactNode } from "react";

const FEATURES = [
  { icon: Zap, title: "PDV rápido", text: "Leitor de código, Pix, fiado e boleto na mesma venda." },
  { icon: ShieldCheck, title: "Fiado sob controle", text: "Cobre pelo WhatsApp em um clique." },
  { icon: Smartphone, title: "Instale como app", text: "Funciona no balcão, no estoque ou em casa." },
];

function Brand() {
  return (
    <div className="flex items-center gap-3">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-sm font-extrabold text-ink">CC</span>
      <div>
        <div className="font-display text-lg font-bold leading-tight tracking-tight">Caixa Certo</div>
        <div className="text-sm text-white/70">Mercado</div>
      </div>
    </div>
  );
}

/** Moldura das telas de acesso: painel da marca à esquerda (faixa no topo no celular) e conteúdo à direita. */
export default function AuthLayout({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="flex min-h-[100dvh] flex-col pt-safe lg:grid lg:grid-cols-2">
      <aside className="p-3 sm:p-4 lg:sticky lg:top-0 lg:h-[100dvh]">
        <div className="leafy leafy-dim flex h-full flex-col justify-between rounded-4xl p-4 lg:gap-8 lg:overflow-y-auto lg:p-11">
          <Brand />
          <div className="hidden max-w-md lg:block">
            <h2 className="display text-5xl xl:text-6xl">O jeito mais simples de gerir o seu mercadinho.</h2>
            <p className="mt-5 text-base leading-relaxed text-white/80">Venda, caixa, estoque e fiado em um só lugar, no computador ou no celular.</p>
            <ul className="mt-9 space-y-5">
              {FEATURES.map((f) => (
                <li key={f.title} className="flex items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full lg-dark"><f.icon className="h-[18px] w-[18px]" /></span>
                  <div><div className="font-semibold leading-snug">{f.title}</div><div className="text-sm text-white/70">{f.text}</div></div>
                </li>
              ))}
            </ul>
          </div>
          <div className="hidden text-xs text-white/60 lg:block">© {new Date().getFullYear()} Caixa Certo Mercado</div>
        </div>
      </aside>
      <main className="pb-safe flex flex-1 items-start justify-center lg:items-center">
        <div className={`w-full px-5 py-6 lg:py-10 ${wide ? "max-w-xl" : "max-w-[424px]"}`}>{children}</div>
      </main>
    </div>
  );
}
