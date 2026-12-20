"""Consulta pública de CNPJ (BrasilAPI) e CEP (ViaCEP) para preencher o cadastro."""
import httpx

from ..errors import BusinessError

TIMEOUT = httpx.Timeout(8)


def _get(url: str, what: str) -> dict:
    try:
        r = httpx.get(url, timeout=TIMEOUT)
        if r.status_code in (400, 404):
            raise BusinessError(f"{what} não encontrado. Preencha à mão.", 404)
        r.raise_for_status()
        data = r.json()
    except (httpx.HTTPError, ValueError):
        raise BusinessError(f"Consulta de {what} indisponível agora. Preencha à mão.", 502) from None
    if not isinstance(data, dict):
        raise BusinessError(f"Consulta de {what} indisponível agora. Preencha à mão.", 502)
    return data


def _s(v: object) -> str:
    return str(v or "").strip()


def cep(number: str) -> dict:
    d = _get(f"https://viacep.com.br/ws/{number}/json/", "CEP")
    if d.get("erro"):
        raise BusinessError("CEP não encontrado. Preencha à mão.", 404)
    return {"street": _s(d.get("logradouro")), "district": _s(d.get("bairro")), "city": _s(d.get("localidade")), "state": _s(d.get("uf"))}


def cnpj(number: str) -> dict:
    d = _get(f"https://brasilapi.com.br/api/cnpj/v1/{number}", "CNPJ")
    regime = "mei" if d.get("opcao_pelo_mei") else "simples_nacional" if d.get("opcao_pelo_simples") else None
    return {
        "legal_name": _s(d.get("razao_social")), "trade_name": _s(d.get("nome_fantasia")),
        "status": _s(d.get("descricao_situacao_cadastral")), "tax_regime": regime, "cep": _s(d.get("cep")),
        "street": " ".join(x for x in (_s(d.get("descricao_tipo_de_logradouro")), _s(d.get("logradouro"))) if x),
        "street_number": _s(d.get("numero")), "complement": _s(d.get("complemento")),
        "district": _s(d.get("bairro")), "city": _s(d.get("municipio")), "state": _s(d.get("uf")),
    }
