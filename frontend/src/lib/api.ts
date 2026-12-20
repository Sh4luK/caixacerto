const BASE = import.meta.env.VITE_API_URL ?? "/api";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const storage = {
  get token() { return localStorage.getItem("cc_token"); },
  set token(v: string | null) { v ? localStorage.setItem("cc_token", v) : localStorage.removeItem("cc_token"); },
  get unit() { return localStorage.getItem("cc_unit"); },
  set unit(v: string | null) { v ? localStorage.setItem("cc_unit", v) : localStorage.removeItem("cc_unit"); },
  get storeId() { return localStorage.getItem("cc_store"); },
  set storeId(v: string | null) { v ? localStorage.setItem("cc_store", v) : localStorage.removeItem("cc_store"); },
};

let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void) { onUnauthorized = fn; }

function detail(body: unknown): string {
  if (body && typeof body === "object" && "detail" in body) {
    const d = (body as { detail: unknown }).detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d)) return d.map((e) => `${(e.loc ?? []).slice(1).join(".")}: ${e.msg}`).join("; ");
  }
  return "Erro inesperado";
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; form?: FormData; raw?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (storage.token) headers.Authorization = `Bearer ${storage.token}`;
  // A carga inicial não manda a unidade guardada: ela pode ser de outra loja usada antes neste aparelho.
  const bootstrap = !opts.method && opts.body === undefined && (path === "/store" || path === "/units");
  if (storage.unit && !bootstrap) headers["X-Unit-Id"] = storage.unit;
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(BASE + path, { method: opts.method ?? (body ? "POST" : "GET"), headers, body });
  if (res.status === 401 && storage.token) {
    onUnauthorized();
  }
  if (opts.raw) {
    if (!res.ok) throw new ApiError(res.status, "Falha no download");
    return res as unknown as T;
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, detail(data));
  return data as T;
}

export const get = <T,>(p: string) => api<T>(p);
export const post = <T,>(p: string, body?: unknown) => api<T>(p, { method: "POST", body: body ?? {} });
export const put = <T,>(p: string, body: unknown) => api<T>(p, { method: "PUT", body });
export const del = <T,>(p: string) => api<T>(p, { method: "DELETE" });

export async function download(path: string, filename: string) {
  const res = await api<Response>(path, { raw: true });
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // alguns navegadores de celular só leem o blob depois do clique
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
