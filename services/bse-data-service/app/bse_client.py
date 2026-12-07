"""Synchronous wrapper around the unofficial `bse` package.

Turns its raw responses into clean dicts and its many failure types into two:
SymbolNotFound and UpstreamError. Callers run these methods in a thread pool.
"""

import csv
import logging
import tempfile
import threading
from datetime import date, datetime
from pathlib import Path
from typing import Any

from bse import BSE

log = logging.getLogger("bse-data-service")

# The package still defaults to "S&P BSE SENSEX", which BSE now answers with [].
DEFAULT_INDEX_FOR_MOVERS = "BSE SENSEX"


class SymbolNotFound(Exception):
    pass


class InvalidParameter(Exception):
    pass


class UpstreamError(Exception):
    pass


def _failed(what: str, exc: Exception) -> UpstreamError:
    log.warning("BSE %s failed: %s: %s", what, type(exc).__name__, exc)
    return UpstreamError(f"BSE request for {what} failed or returned an unexpected response")


def _number(value: Any) -> float:
    return float(str(value).replace(",", "").strip())


class BseClient:
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = data_dir
        self._bse: Any = None
        self._lock = threading.Lock()

    def start(self) -> Any:
        """Creates the single shared BSE session (idempotent)."""
        with self._lock:
            if self._bse is None:
                self.data_dir.mkdir(parents=True, exist_ok=True)
                self._bse = BSE(self.data_dir)
            return self._bse

    def close(self) -> None:
        with self._lock:
            if self._bse is not None:
                self._bse.exit()
                self._bse = None

    def scripcode(self, symbol: str) -> str | None:
        """None means BSE does not know the symbol (cacheable)."""
        try:
            return str(self.start().getScripCode(symbol))
        except ValueError as exc:
            if str(exc).startswith("Could not find"):
                return None
            raise _failed(f"symbol lookup {symbol}", exc) from exc
        except Exception as exc:
            raise _failed(f"symbol lookup {symbol}", exc) from exc

    def quote(self, scripcode: str) -> dict[str, float]:
        try:
            raw = self.start().quote(scripcode)
            return {
                "open": _number(raw["Open"]),
                "high": _number(raw["High"]),
                "low": _number(raw["Low"]),
                "close": _number(raw["LTP"]),  # BSE sends no close: last traded price
                "prev_close": _number(raw["PrevClose"]),
            }
        except Exception as exc:
            raise _failed(f"quote {scripcode}", exc) from exc

    def history(self, scripcode: str) -> list[dict]:
        try:
            data = self.start().equityPriceVolumeT12M(scripcode)["Data"]
            if not data["data"]:
                return []
            at = {field: i for i, field in enumerate(data["fields"])}
            return [
                {
                    "date": datetime.strptime(row[at["dttm"]], "%a %b %d %Y %H:%M:%S").date(),
                    "price": _number(row[at["vale1"]]),
                    "volume": int(_number(row[at["vole"]])),
                }
                for row in data["data"]
            ]
        except Exception as exc:
            raise _failed(f"history {scripcode}", exc) from exc

    def index_names(self) -> list[dict[str, str]]:
        try:
            rows = self.start().fetchIndexNames()["Table"]
            return [{"code": r["Indx_cd"], "name": r["shortalias"]} for r in rows]
        except Exception as exc:
            raise _failed("index names", exc) from exc

    def index_history(self, code: str, start: date, end: date, period: str) -> list[dict]:
        try:
            client = self.start()
            # A private folder per call: concurrent downloads can't collide and
            # nothing accumulates on disk.
            with tempfile.TemporaryDirectory(dir=self.data_dir) as folder:
                path = client.fetchHistoricalIndexData(code, start, end, period, folder=folder)
                if path is None:
                    return []
                with open(path, encoding="utf-8-sig", newline="") as handle:
                    reader = csv.DictReader(handle)
                    rows = []
                    for raw in reader:
                        row = {k.strip().lower(): v for k, v in raw.items() if k}
                        rows.append(
                            {
                                "date": datetime.strptime(row["date"].strip(), "%d-%B-%Y").date(),
                                "open": _number(row["open"]),
                                "high": _number(row["high"]),
                                "low": _number(row["low"]),
                                "close": _number(row["close"]),
                            }
                        )
                    return rows
        except Exception as exc:
            raise _failed(f"index history {code}", exc) from exc

    def announcements(self, scripcode: str, page: int, start: datetime, end: datetime) -> tuple[list[dict], int]:
        try:
            # Keywords matter: the second positional argument is from_date.
            raw = self.start().announcements(page_no=page, scripcode=scripcode, from_date=start, to_date=end)
            rows = raw["Table"]
            total = int(raw["Table1"][0]["ROWCNT"]) if raw.get("Table1") else 0
            return rows, total
        except Exception as exc:
            raise _failed(f"announcements {scripcode}", exc) from exc

    def movers(self, kind: str, by: str, name: str | None, pct_change: str) -> list[dict]:
        client = self.start()
        if by == "group":
            name = (name or "A").upper()
            if name not in BSE.valid_groups:
                raise InvalidParameter(f"'{name}' is not a valid BSE stock group")
        elif by == "index":
            name = name or DEFAULT_INDEX_FOR_MOVERS
        else:
            name = None
        try:
            fetch = client.gainers if kind == "gainers" else client.losers
            rows = fetch(by=by, name=name, pct_change=pct_change)
            if not isinstance(rows, list):
                raise TypeError("expected a list")
            return rows
        except Exception as exc:
            raise _failed(kind, exc) from exc
