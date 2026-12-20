/** CPF, CNPJ, CEP e telefone: máscara e validação (mesmas regras de backend/app/documents.py). */
const digits = (v: string) => v.replace(/\D/g, "");
/** O CNPJ aceita letras nas 12 primeiras posições (formato alfanumérico). */
const alnum = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "");

const mask = (v: string, pattern: string) => {
  let out = "", i = 0;
  for (const c of pattern) {
    if (i >= v.length) break;
    out += c === "#" ? v[i++] : c;
  }
  return out;
};
export const maskCpf = (v: string) => mask(digits(v), "###.###.###-##");
export const maskCnpj = (v: string) => mask(alnum(v), "##.###.###/####-##");
export const maskCep = (v: string) => mask(digits(v), "#####-###");
export const maskPhone = (v: string) => { const n = digits(v); return mask(n, n.length > 10 ? "(##) #####-####" : "(##) ####-####"); };

const check = (values: number[], weights: number[]) => {
  const r = values.reduce((s, v, i) => s + v * weights[i], 0) % 11;
  return r < 2 ? 0 : 11 - r;
};
export const validCpf = (v: string) => {
  const n = digits(v);
  if (n.length !== 11 || new Set(n).size === 1) return false;
  const d = [...n].map(Number);
  return d[9] === check(d.slice(0, 9), [10, 9, 8, 7, 6, 5, 4, 3, 2]) && d[10] === check(d.slice(0, 10), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
};
export const validCnpj = (v: string) => {
  const n = alnum(v);
  if (!/^[A-Z0-9]{12}\d{2}$/.test(n) || new Set(n).size === 1) return false;
  const d = [...n].map((c) => c.charCodeAt(0) - 48), w = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  return d[12] === check(d.slice(0, 12), w) && d[13] === check(d.slice(0, 13), [6, ...w]);
};
export const validPhone = (v: string) => [10, 11].includes(digits(v).length);
export const validCep = (v: string) => digits(v).length === 8;
/** Para URL: sem pontos, barra ou traço. */
export const bareDocument = alnum;
