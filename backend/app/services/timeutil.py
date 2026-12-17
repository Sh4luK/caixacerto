from datetime import date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import func


def store_now(tz: str) -> datetime:
    return datetime.now(ZoneInfo(tz))


def store_today(tz: str) -> date:
    return store_now(tz).date()


def local_date(col, tz: str):
    """Data local (fuso da loja) de uma coluna timestamptz, calculada no banco."""
    return func.date(func.timezone(tz, col))


def local_hour(col, tz: str):
    return func.extract("hour", func.timezone(tz, col))


def local_dow(col, tz: str):
    return func.extract("isodow", func.timezone(tz, col))
