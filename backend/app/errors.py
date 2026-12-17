from fastapi import HTTPException, status


class BusinessError(HTTPException):
    def __init__(self, detail: str, code: int = status.HTTP_422_UNPROCESSABLE_CONTENT):
        super().__init__(code, detail)


def not_found(what: str = "Registro") -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, f"{what} não encontrado")
