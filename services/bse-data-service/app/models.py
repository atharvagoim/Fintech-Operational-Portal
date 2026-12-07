"""Response shapes."""

from datetime import date, datetime
from typing import Any

from pydantic import BaseModel


class Health(BaseModel):
    status: str = "ok"


class Quote(BaseModel):
    symbol: str
    scripcode: str
    open: float
    high: float
    low: float
    close: float
    prev_close: float
    fetched_at: datetime


class PricePoint(BaseModel):
    date: date
    price: float
    volume: int


class History(BaseModel):
    symbol: str
    scripcode: str
    count: int
    data: list[PricePoint]
    fetched_at: datetime


class IndexInfo(BaseModel):
    code: str
    name: str


class Indices(BaseModel):
    count: int
    data: list[IndexInfo]
    fetched_at: datetime


class IndexRow(BaseModel):
    date: date
    open: float
    high: float
    low: float
    close: float


class IndexHistory(BaseModel):
    index: str
    period: str
    count: int
    data: list[IndexRow]
    fetched_at: datetime


class Announcements(BaseModel):
    symbol: str
    scripcode: str
    page: int
    total: int
    data: list[dict[str, Any]]
    fetched_at: datetime


class Movers(BaseModel):
    type: str
    by: str
    count: int
    data: list[dict[str, Any]]
    fetched_at: datetime
