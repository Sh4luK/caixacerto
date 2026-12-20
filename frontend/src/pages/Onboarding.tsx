import { useEffect, useRef, useState } from "react";
import AuthLayout from "../components/AuthLayout";
import { ApiError, get, post } from "../lib/api";
import { useAuth } from "../lib/auth";
import { bareDocument, maskCep, maskCnpj, maskCpf, maskPhone, validCep, validCnpj, validCpf, validPhone } from "../lib/documents";

const SEGMENTS = [["mercado", "Mercado"], ["padaria", "Padaria"], ["hortifruti", "Hortifrúti"], ["conveniencia", "Conveniência"], ["acougue", "Açougue"], ["bebidas", "Bebidas"], ["outro", "Outro"]];
const SIZES = [["mei", "MEI"], ["me", "Microempresa"], ["pequena", "Pequena empresa"], ["media", "Média empresa"]];
const REGIMES = [["mei", "MEI"], ["simples_nacional", "Simples Nacional"], ["lucro_presumido", "Lucro Presumido"], ["lucro_real", "Lucro Real"]];
const UFS = "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");
const STEPS = ["Responsável", "Negócio", "Endereço", "Operação"];

interface Form {
  owner_name: string; cpf: string; phone: string;
  has_cnpj: boolean; cnpj: string; store_name: string; legal_name: string; segment: string;
  cep: string; street: string; street_number: string; complement: string; district: string; city: string; state: string;
  size: string; register_count: string; tax_regime: string;
}
type Errors = Partial<Record<keyof Form, string>>;
interface CnpjInfo { legal_name: string; trade_name: string; status: string; tax_regime: string | null; cep: string; street: string; street_number: string; complement: string; district: string; city: string; state: string }
interface CepInfo { street: string; district: string; city: string; state: string }

function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="auth-label">{label}</label>
      {children}
      {hint && !error && <p id={`${id}-hint`} className="mt-1 text-xs text-slate-600">{hint}</p>}
      {error && <p id={`${id}-err`} role="alert" className="mt-1 text-xs font-medium text-red-600">{error}</p>}
    </div>
  );
}

const cut = (v: string | null | undefined, n: number) => (v ?? "").trim().slice(0, n);

export default function Onboarding() {
  const { user, store, reload, logout } = useAuth();
  const [step, setStep] = useState(0);
  const [f, setF] = useState<Form>({
    owner_name: user?.name ?? "", cpf: "", phone: "",
    has_cnpj: true, cnpj: "", store_name: store?.name ?? "", legal_name: "", segment: "mercado",
    cep: "", street: "", street_number: "", complement: "", district: "", city: "", state: "",
    size: "mei", register_count: "1", tax_regime: "",
  });
  const [errors, setErrors] = useState<Errors>({});
  const [apiErr, setApiErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [cnpjState, setCnpjState] = useState<{ loading: boolean; error: string; warn: string }>({ loading: false, error: "", warn: "" });
  const [cepState, setCepState] = useState<{ loading: boolean; error: string }>({ loading: false, error: "" });
  const title = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  const cnpjNow = useRef(""), cnpjDone = useRef(""), cepNow = useRef(""), cepDone = useRef("");

  useEffect(() => {
    if (first.current) { first.current = false; return; }
    title.current?.focus();
  }, [step]);

  const patch = (p: Partial<Form>) => { setF((o) => ({ ...o, ...p })); setErrors((e) => { const n = { ...e }; for (const k of Object.keys(p)) delete n[k as keyof Form]; return n; }); };
  const text = (k: keyof Form, max: number, tf?: (v: string) => string) => ({
    value: f[k] as string, maxLength: max,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => patch({ [k]: tf ? tf(e.target.value) : e.target.value }),
  });
  const aria = (k: keyof Form, hint = false) => ({
    "aria-invalid": errors[k] ? true : undefined,
    "aria-describedby": errors[k] ? `${k}-err` : hint ? `${k}-hint` : undefined,
  });

  const lookupCep = async (masked: string) => {
    const n = masked.replace(/\D/g, "");
    cepNow.current = n;
    if (n.length !== 8 || cepDone.current === n) return;
    cepDone.current = n;
    setCepState({ loading: true, error: "" });
    try {
      const d = await get<CepInfo>(`/lookup/cep/${n}`);
      if (cepNow.current !== n) return;
      setF((o) => ({ ...o, street: cut(d.street, 120) || o.street, district: cut(d.district, 80) || o.district, city: cut(d.city, 80) || o.city, state: UFS.includes(d.state) ? d.state : o.state }));
      setCepState({ loading: false, error: "" });
    } catch (e) {
      if (cepNow.current !== n) return;
      setCepState({ loading: false, error: e instanceof Error ? e.message : "Consulta indisponível. Preencha à mão." });
    }
  };

  const lookupCnpj = async (masked: string) => {
    const n = bareDocument(masked);
    cnpjNow.current = validCnpj(masked) ? n : "";
    setCnpjState((s) => (cnpjNow.current ? s : { loading: false, error: "", warn: "" }));
    if (!cnpjNow.current || cnpjDone.current === n) return;
    cnpjDone.current = n;
    setCnpjState({ loading: true, error: "", warn: "" });
    try {
      const d = await get<CnpjInfo>(`/lookup/cnpj/${n}`);
      if (cnpjNow.current !== n) return;
      const cepN = d.cep.replace(/\D/g, "");
      if (cepN.length === 8) { cepDone.current = cepN; cepNow.current = cepN; }
      setF((o) => ({
        ...o,
        legal_name: cut(d.legal_name, 160) || o.legal_name,
        store_name: cut(d.trade_name, 120) || o.store_name,
        tax_regime: d.tax_regime || o.tax_regime,
        cep: cepN.length === 8 ? maskCep(cepN) : o.cep,
        street: cut(d.street, 120) || o.street,
        street_number: cut(d.street_number, 10) || o.street_number,
        complement: cut(d.complement, 60) || o.complement,
        district: cut(d.district, 80) || o.district,
        city: cut(d.city, 80) || o.city,
        state: UFS.includes(d.state) ? d.state : o.state,
      }));
      const st = d.status.trim();
      setCnpjState({ loading: false, error: "", warn: st && st.toUpperCase() !== "ATIVA" ? `Situação cadastral deste CNPJ: ${st}. Você pode continuar, mas confira o número.` : "" });
    } catch (e) {
      if (cnpjNow.current !== n) return;
      setCnpjState({ loading: false, error: e instanceof Error ? e.message : "Consulta indisponível. Preencha à mão.", warn: "" });
    }
  };

  const validate = (s: number): Errors => {
    const e: Errors = {};
    if (s === 0) {
      if (f.owner_name.trim().length < 2) e.owner_name = "Informe seu nome completo";
      if (!validCpf(f.cpf)) e.cpf = "CPF inválido";
      if (!validPhone(f.phone)) e.phone = "Informe o telefone com DDD";
    } else if (s === 1) {
      if (f.has_cnpj) {
        if (!validCnpj(f.cnpj)) e.cnpj = "CNPJ inválido";
        if (!f.legal_name.trim()) e.legal_name = "Informe a razão social";
      }
      if (f.store_name.trim().length < 2) e.store_name = f.has_cnpj ? "Informe o nome fantasia" : "Informe o nome do negócio";
    } else if (s === 2) {
      if (!validCep(f.cep)) e.cep = "CEP deve ter 8 números";
      if (!f.street.trim()) e.street = "Informe a rua";
      if (!f.street_number.trim()) e.street_number = "Informe o número (ou S/N)";
      if (!f.district.trim()) e.district = "Informe o bairro";
      if (!f.city.trim()) e.city = "Informe a cidade";
      if (!UFS.includes(f.state)) e.state = "Escolha o estado";
    } else {
      const n = Number(f.register_count);
      if (!Number.isInteger(n) || n < 1 || n > 99) e.register_count = "Informe de 1 a 99 caixas";
      if (f.has_cnpj && !f.tax_regime) e.tax_regime = "Escolha o regime tributário";
    }
    return e;
  };

  const next = async () => {
    const e = validate(step);
    setErrors(e);
    if (Object.keys(e).length) { setTimeout(() => (document.querySelector("[aria-invalid=true]") as HTMLElement | null)?.focus(), 0); return; }
    if (step < 3) { setStep(step + 1); return; }
    setBusy(true);
    setApiErr("");
    try {
      await post("/onboarding", {
        owner_name: f.owner_name.trim(), cpf: f.cpf, phone: f.phone, has_cnpj: f.has_cnpj, cnpj: f.has_cnpj ? f.cnpj : null,
        store_name: f.store_name.trim(), legal_name: f.has_cnpj ? f.legal_name.trim() : null, segment: f.segment,
        cep: f.cep, street: f.street.trim(), street_number: f.street_number.trim(), complement: f.complement.trim() || null,
        district: f.district.trim(), city: f.city.trim(), state: f.state, size: f.size, register_count: Number(f.register_count),
        tax_regime: f.has_cnpj ? f.tax_regime : null,
      });
      await reload();
    } catch (err) {
      setApiErr(err instanceof ApiError || err instanceof Error ? err.message : "Erro inesperado");
      setBusy(false);
    }
  };

  const choice = (has: boolean, t: string, d: string) => { const on = f.has_cnpj === has; return (
    <button type="button" role="radio" aria-checked={on} onClick={() => patch({ has_cnpj: has })}
      className={`min-h-[44px] rounded-2xl border p-3.5 text-left transition ${on ? "border-brand-700 bg-brand-50 ring-4 ring-brand-100" : "border-slate-300 bg-white hover:bg-brand-50"}`}>
      <div className="font-semibold text-slate-900">{t}</div>
      <div className="text-xs text-slate-600">{d}</div>
    </button>
  ); };
  const select = (k: keyof Form, opts: string[][]) => (
    <select id={k} className="auth-input" value={f[k] as string} onChange={(e) => patch({ [k]: e.target.value })} {...aria(k)}>
      {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );

  return (
    <AuthLayout wide>
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-slate-600">Etapa {step + 1} de 4 · {STEPS[step]}</p>
        <button type="button" className="auth-link" onClick={logout}>Sair</button>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-300" role="progressbar" aria-valuemin={1} aria-valuemax={4} aria-valuenow={step + 1} aria-label="Progresso do cadastro">
        <div className="h-full rounded-full bg-brand-700 transition-all" style={{ width: `${((step + 1) / 4) * 100}%` }} />
      </div>
      <h1 ref={title} tabIndex={-1} className="auth-title mt-6 text-3xl sm:text-4xl outline-none">
        {["Dados do responsável", "Dados do negócio", "Endereço", "Operação"][step]}
      </h1>
      <p className="mb-5 mt-1 text-sm text-slate-600">Configure sua loja em poucos passos. Seus dados ficam guardados ao voltar.</p>

      <form noValidate onSubmit={(e) => { e.preventDefault(); next(); }} className="space-y-4">
        {step === 0 && (<>
          <Field id="owner_name" label="Nome completo" error={errors.owner_name}>
            <input id="owner_name" className="auth-input" autoComplete="name" {...text("owner_name", 120)} {...aria("owner_name")} />
          </Field>
          <Field id="cpf" label="CPF" error={errors.cpf}>
            <input id="cpf" className="auth-input" inputMode="numeric" autoComplete="off" placeholder="000.000.000-00" {...text("cpf", 14, maskCpf)} {...aria("cpf")} />
          </Field>
          <Field id="phone" label="WhatsApp ou telefone" error={errors.phone}>
            <input id="phone" className="auth-input" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="(00) 00000-0000" {...text("phone", 15, maskPhone)} {...aria("phone")} />
          </Field>
        </>)}

        {step === 1 && (<>
          <div role="radiogroup" aria-label="Tipo de documento do negócio" className="grid gap-3 sm:grid-cols-2">
            {choice(true, "Tenho CNPJ", "Empresa ou MEI com CNPJ")}
            {choice(false, "Sou autônomo e uso CPF", "Sem CNPJ por enquanto")}
          </div>
          {f.has_cnpj ? (<>
            <Field id="cnpj" label="CNPJ" error={errors.cnpj} hint="Ao digitar o CNPJ completo, buscamos os dados da empresa.">
              <input id="cnpj" className="auth-input" autoComplete="off" autoCapitalize="characters" placeholder="00.000.000/0000-00"
                {...text("cnpj", 18, maskCnpj)} onChange={(e) => { const v = maskCnpj(e.target.value); patch({ cnpj: v }); lookupCnpj(v); }} {...aria("cnpj", true)} />
            </Field>
            <div aria-live="polite">
              {cnpjState.loading && <p className="text-sm text-slate-600">Consultando…</p>}
              {cnpjState.error && <p className="text-sm text-amber-700">{cnpjState.error}</p>}
              {cnpjState.warn && <p className="text-sm text-amber-700">{cnpjState.warn}</p>}
            </div>
            <Field id="store_name" label="Nome fantasia" error={errors.store_name}>
              <input id="store_name" className="auth-input" autoComplete="organization" {...text("store_name", 120)} {...aria("store_name")} />
            </Field>
            <Field id="legal_name" label="Razão social" error={errors.legal_name}>
              <input id="legal_name" className="auth-input" autoComplete="off" {...text("legal_name", 160)} {...aria("legal_name")} />
            </Field>
          </>) : (<>
            <Field id="store_name" label="Nome do negócio" error={errors.store_name}>
              <input id="store_name" className="auth-input" autoComplete="organization" {...text("store_name", 120)} {...aria("store_name")} />
            </Field>
            <p className="rounded-2xl bg-brand-50 px-3.5 py-2.5 text-sm text-slate-700">Usaremos o CPF já informado{validCpf(f.cpf) ? ` (${f.cpf})` : ""} como documento do negócio.</p>
            <p className="rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">Com CPF você vende e imprime recibos, mas não emite NFC-e. Você pode informar um CNPJ depois, em Ajustes.</p>
          </>)}
          <Field id="segment" label="Segmento">{select("segment", SEGMENTS)}</Field>
        </>)}

        {step === 2 && (<>
          <Field id="cep" label="CEP" error={errors.cep} hint="Ao digitar o CEP completo, preenchemos o endereço.">
            <input id="cep" className="auth-input" inputMode="numeric" autoComplete="postal-code" placeholder="00000-000"
              {...text("cep", 9, maskCep)} onChange={(e) => { const v = maskCep(e.target.value); patch({ cep: v }); lookupCep(v); }} {...aria("cep", true)} />
          </Field>
          <div aria-live="polite">
            {cepState.loading && <p className="text-sm text-slate-600">Consultando…</p>}
            {cepState.error && <p className="text-sm text-amber-700">{cepState.error}</p>}
          </div>
          <Field id="street" label="Rua" error={errors.street}>
            <input id="street" className="auth-input" autoComplete="address-line1" {...text("street", 120)} {...aria("street")} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="street_number" label="Número" error={errors.street_number}>
              <input id="street_number" className="auth-input" autoComplete="off" {...text("street_number", 10)} {...aria("street_number")} />
            </Field>
            <Field id="complement" label="Complemento (opcional)">
              <input id="complement" className="auth-input" autoComplete="address-line2" {...text("complement", 60)} />
            </Field>
          </div>
          <Field id="district" label="Bairro" error={errors.district}>
            <input id="district" className="auth-input" autoComplete="off" {...text("district", 80)} {...aria("district")} />
          </Field>
          <div className="grid grid-cols-[1fr_6rem] gap-4">
            <Field id="city" label="Cidade" error={errors.city}>
              <input id="city" className="auth-input" autoComplete="address-level2" {...text("city", 80)} {...aria("city")} />
            </Field>
            <Field id="state" label="UF" error={errors.state}>
              <select id="state" className="auth-input" value={f.state} onChange={(e) => patch({ state: e.target.value })} {...aria("state")} autoComplete="address-level1">
                <option value="">UF</option>
                {UFS.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </Field>
          </div>
        </>)}

        {step === 3 && (<>
          <Field id="size" label="Porte">{select("size", SIZES)}</Field>
          <Field id="register_count" label="Quantidade de caixas/PDVs" error={errors.register_count}>
            <input id="register_count" className="auth-input" inputMode="numeric" autoComplete="off" {...text("register_count", 2, (v) => v.replace(/\D/g, ""))} {...aria("register_count")} />
          </Field>
          {f.has_cnpj ? (
            <Field id="tax_regime" label="Regime tributário" error={errors.tax_regime}>
              <select id="tax_regime" className="auth-input" value={f.tax_regime} onChange={(e) => patch({ tax_regime: e.target.value })} {...aria("tax_regime")}>
                <option value="">Escolha…</option>
                {REGIMES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
          ) : <p className="text-sm text-slate-600">O regime tributário só é necessário para quem tem CNPJ.</p>}
        </>)}

        {apiErr && <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">{apiErr}</div>}

        <div className="flex gap-3 pt-2">
          {step > 0 && <button type="button" className="auth-btn-alt" disabled={busy} onClick={() => setStep(step - 1)}>Voltar</button>}
          <button type="submit" className="auth-btn flex-1" disabled={busy}>{step < 3 ? "Continuar" : busy ? "Concluindo…" : "Concluir"}</button>
        </div>
      </form>
    </AuthLayout>
  );
}
