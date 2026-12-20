"""CPF e CNPJ: limpeza, dígitos verificadores e formatação.
O CNPJ aceita letras nas 12 primeiras posições (formato alfanumérico, desde julho de 2026)."""


def _clean(v: str) -> str:
    return "".join(c for c in v.upper() if c.isascii() and c.isalnum())


def _digit(values: list[int], weights: list[int]) -> int:
    r = sum(v * w for v, w in zip(values, weights, strict=True)) % 11
    return 0 if r < 2 else 11 - r


def format_cpf(v: str) -> str:
    n = _clean(v)
    ok = len(n) == 11 and n.isdigit() and len(set(n)) > 1
    if ok:
        d = [int(c) for c in n]
        ok = d[9] == _digit(d[:9], list(range(10, 1, -1))) and d[10] == _digit(d[:10], list(range(11, 1, -1)))
    if not ok:
        raise ValueError("CPF inválido")
    return f"{n[:3]}.{n[3:6]}.{n[6:9]}-{n[9:]}"


def format_cnpj(v: str) -> str:
    n = _clean(v)
    ok = len(n) == 14 and n[12:].isdigit() and len(set(n)) > 1
    if ok:
        d = [ord(c) - 48 for c in n]
        w = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        ok = d[12] == _digit(d[:12], w) and d[13] == _digit(d[:13], [6, *w])
    if not ok:
        raise ValueError("CNPJ inválido")
    return f"{n[:2]}.{n[2:5]}.{n[5:8]}/{n[8:12]}-{n[12:]}"


def parse_document(v: str | None) -> tuple[str, str | None]:
    """Devolve (tipo, documento formatado); vazio conta como CPF não informado."""
    if not v or not _clean(v):
        return "cpf", None
    return ("cpf", format_cpf(v)) if len(_clean(v)) <= 11 else ("cnpj", format_cnpj(v))
