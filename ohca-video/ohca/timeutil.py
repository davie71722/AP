"""時間格式：內部一律整數毫秒，顯示 HH:MM:SS.sss。"""
from __future__ import annotations

import re
from decimal import ROUND_HALF_UP, Decimal
from typing import Optional

_HMS = re.compile(r"^\s*(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s*$")


def fmt_ms(ms: Optional[int]) -> str:
    if ms is None:
        return ""
    sign = "-" if ms < 0 else ""
    ms = abs(int(ms))
    h, rem = divmod(ms, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, milli = divmod(rem, 1000)
    return f"{sign}{h:02d}:{m:02d}:{s:02d}.{milli:03d}"


def fmt_sec(ms: Optional[int]) -> str:
    """給人讀的秒數，例如 12.5 秒。"""
    if ms is None:
        return "—"
    v = Decimal(int(ms)) / Decimal(1000)
    v = v.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
    s = format(v.normalize(), "f")
    return f"{s} 秒"


def parse_time(value) -> Optional[int]:
    """接受 'HH:MM:SS.sss'、'MM:SS'、秒數（數字或字串）。回傳毫秒。"""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return int(Decimal(str(value)) * 1000)
    text = str(value).strip()
    if text == "":
        return None
    m = _HMS.match(text)
    if m:
        h = int(m.group(1) or 0)
        mi = int(m.group(2))
        sec = Decimal(m.group(3))
        return int(h * 3_600_000 + mi * 60_000 + (sec * 1000).to_integral_value(ROUND_HALF_UP))
    if text.lower().endswith("ms"):
        return int(Decimal(text[:-2]))
    if text.lower().endswith("s"):
        text = text[:-1]
    return int((Decimal(text) * 1000).to_integral_value(ROUND_HALF_UP))


def round2(x: Optional[float]) -> Optional[float]:
    """比率最後才四捨五入到小數點後兩位（四捨五入而非銀行家捨入）。"""
    if x is None:
        return None
    return float(Decimal(repr(x)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def pct(num: int, den: int) -> Optional[float]:
    if den is None or den <= 0 or num is None:
        return None
    return round2(100.0 * num / den)
