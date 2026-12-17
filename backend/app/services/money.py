from decimal import ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")
MILLI = Decimal("0.001")


def money(v) -> Decimal:
    return Decimal(v).quantize(CENT, rounding=ROUND_HALF_UP)


def qty(v) -> Decimal:
    return Decimal(v).quantize(MILLI, rounding=ROUND_HALF_UP)
