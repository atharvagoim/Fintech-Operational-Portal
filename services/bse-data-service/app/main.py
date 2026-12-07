"""HTTP layer: routes, auth, rate limit, caching, logging and error mapping."""

import logging
import os
import secrets
import time
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated, Literal

from dotenv import find_dotenv, load_dotenv
from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Path as PathParam, Query, Request, Response
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from .bse_client import BseClient, InvalidParameter, SymbolNotFound, UpstreamError
from .cache import Cache, RateLimiter
from .models import Announcements, Health, History, IndexHistory, Indices, Movers, Quote

load_dotenv(find_dotenv())

log = logging.getLogger("bse-data-service")
if not log.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(handler)
    log.setLevel(logging.INFO)

DAY = 24 * 60 * 60


def _env_number(name: str, default: float) -> float:
    return float(os.getenv(name) or default)


@dataclass
class Settings:
    api_key: str = field(default_factory=lambda: os.getenv("SERVICE_API_KEY", ""))
    data_dir: Path = field(
        default_factory=lambda: Path(
            # Only /tmp is writable on Vercel.
            os.getenv("BSE_DATA_DIR") or ("/tmp/bse_data" if os.getenv("VERCEL") else "./bse_data")
        )
    )
    ttl_quote: float = field(default_factory=lambda: _env_number("TTL_QUOTE_SECONDS", 60))
    ttl_history: float = field(default_factory=lambda: _env_number("TTL_HISTORY_SECONDS", 300))
    ttl_announcements: float = field(default_factory=lambda: _env_number("TTL_ANNOUNCEMENTS_SECONDS", 300))
    ttl_movers: float = field(default_factory=lambda: _env_number("TTL_MOVERS_SECONDS", 300))
    ttl_indices: float = field(default_factory=lambda: _env_number("TTL_INDICES_SECONDS", DAY))
    ttl_symbols: float = field(default_factory=lambda: _env_number("TTL_SYMBOLS_SECONDS", DAY))
    rate_limit_per_minute: int = field(default_factory=lambda: int(_env_number("RATE_LIMIT_PER_MINUTE", 30)))
    announcements_days: int = field(default_factory=lambda: int(_env_number("ANNOUNCEMENTS_LOOKBACK_DAYS", 365)))
    # Only behind a proxy that overwrites X-Forwarded-For (Vercel does).
    trust_proxy: bool = field(default_factory=lambda: bool(os.getenv("VERCEL") or os.getenv("TRUST_PROXY")))


Symbol = Annotated[str, PathParam(pattern=r"^[A-Za-z0-9&\-]{1,20}$", description="BSE symbol, e.g. HDFCBANK")]


def create_app(settings: Settings | None = None, client: BseClient | None = None, prefix: str = "") -> FastAPI:
    settings = settings or Settings()
    client = client or BseClient(settings.data_dir)
    cache = Cache(
        {
            "quote": settings.ttl_quote,
            "history": settings.ttl_history,
            "announcements": settings.ttl_announcements,
            "movers": settings.ttl_movers,
            "indices": settings.ttl_indices,
            "symbols": settings.ttl_symbols,
            "index_history": settings.ttl_history,
        }
    )
    limiter = RateLimiter(settings.rate_limit_per_minute)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        await run_in_threadpool(client.start)
        try:
            yield
        finally:
            await run_in_threadpool(client.close)

    app = FastAPI(
        title="bse-data-service",
        lifespan=lifespan,
        docs_url=f"{prefix}/docs",
        openapi_url=f"{prefix}/openapi.json",
        redoc_url=None,
    )

    def guard(request: Request, x_api_key: Annotated[str | None, Header()] = None) -> None:
        # Rate limit first so that guessing keys is limited too.
        ip = request.client.host if request.client else "unknown"
        if settings.trust_proxy:
            ip = request.headers.get("x-forwarded-for", ip).split(",")[0].strip()
        retry_after = limiter.check(ip)
        if retry_after:
            raise HTTPException(429, "Rate limit exceeded, slow down", {"Retry-After": str(retry_after)})
        if not settings.api_key:
            raise HTTPException(503, "SERVICE_API_KEY is not configured on the server")
        if not x_api_key or not secrets.compare_digest(x_api_key.encode(), settings.api_key.encode()):
            raise HTTPException(401, "Missing or invalid X-API-Key header")

    @app.middleware("http")
    async def log_requests(request: Request, call_next):
        started = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            # Last line of defence: log the trace, never send it.
            log.exception("unhandled error on %s", request.url.path)
            response = JSONResponse({"detail": "Internal server error"}, status_code=500)
        cache_state = getattr(request.state, "cache", "-")
        if cache_state != "-":
            response.headers["X-Cache"] = cache_state
        log.info(
            "path=%s symbol=%s cache=%s status=%s duration_ms=%.1f",
            request.url.path,
            request.path_params.get("symbol", "-"),
            cache_state,
            response.status_code,
            (time.perf_counter() - started) * 1000,
        )
        return response

    def error(status: int):
        async def handle(_: Request, exc: Exception) -> JSONResponse:
            return JSONResponse({"detail": str(exc)}, status_code=status)

        return handle

    app.add_exception_handler(SymbolNotFound, error(404))
    app.add_exception_handler(InvalidParameter, error(422))
    app.add_exception_handler(UpstreamError, error(502))

    async def cached(request: Request, response: Response, category: str, key: tuple, loader):
        """Cached value plus the time it was fetched from BSE."""
        (value, fetched_at), hit = await cache.get(
            category, key, lambda: (loader(), datetime.now(timezone.utc))
        )
        request.state.cache = "hit" if hit else "miss"
        age = (datetime.now(timezone.utc) - fetched_at).total_seconds()
        response.headers["Cache-Control"] = f"private, max-age={max(0, cache.ttl(category) - int(age))}"
        return value, fetched_at

    async def resolve(symbol: str) -> tuple[str, str]:
        symbol = symbol.upper()
        code, _ = await cache.get("symbols", (symbol,), lambda: client.scripcode(symbol))
        if code is None:
            raise SymbolNotFound(f"Unknown BSE symbol: {symbol}")
        return symbol, code

    router = APIRouter()
    protected = APIRouter(dependencies=[Depends(guard)])

    @router.get("/health")
    async def health() -> Health:
        return Health()

    @protected.get("/quote/{symbol}")
    async def quote(symbol: Symbol, request: Request, response: Response) -> Quote:
        symbol, code = await resolve(symbol)
        data, at = await cached(request, response, "quote", (code,), lambda: client.quote(code))
        return Quote(symbol=symbol, scripcode=code, fetched_at=at, **data)

    @protected.get("/history/{symbol}")
    async def history(symbol: Symbol, request: Request, response: Response) -> History:
        symbol, code = await resolve(symbol)
        data, at = await cached(request, response, "history", (code,), lambda: client.history(code))
        return History(symbol=symbol, scripcode=code, count=len(data), data=data, fetched_at=at)

    @protected.get("/indices")
    async def indices(request: Request, response: Response) -> Indices:
        data, at = await cached(request, response, "indices", (), client.index_names)
        return Indices(count=len(data), data=data, fetched_at=at)

    @protected.get("/index/{name}/history")
    async def index_history(
        name: Annotated[str, PathParam(max_length=80)],
        request: Request,
        response: Response,
        start: Annotated[date, Query(alias="from")],
        end: Annotated[date, Query(alias="to")],
        period: Literal["D", "M", "Y"] = "D",
    ) -> IndexHistory:
        if start > end:
            raise InvalidParameter("'from' must be on or before 'to'")
        # Only names BSE lists are accepted (they end up in a file name).
        known, _ = await cache.get("indices", (), lambda: (client.index_names(), datetime.now(timezone.utc)))
        wanted = name.strip().casefold()
        code = next((i["code"] for i in known[0] if wanted in (i["code"].casefold(), i["name"].casefold())), None)
        if code is None:
            raise SymbolNotFound(f"Unknown index: {name}. See /indices for valid names")
        data, at = await cached(
            request,
            response,
            "index_history",
            (code, start, end, period),
            lambda: client.index_history(code, start, end, period),
        )
        return IndexHistory(index=code, period=period, count=len(data), data=data, fetched_at=at)

    @protected.get("/announcements/{symbol}")
    async def announcements(
        symbol: Symbol,
        request: Request,
        response: Response,
        page: Annotated[int, Query(ge=1, le=1000)] = 1,
    ) -> Announcements:
        symbol, code = await resolve(symbol)
        end = datetime.now()
        begin = end - timedelta(days=settings.announcements_days)
        (rows, total), at = await cached(
            request,
            response,
            "announcements",
            (code, page),
            lambda: client.announcements(code, page, begin, end),
        )
        return Announcements(symbol=symbol, scripcode=code, page=page, total=total, data=rows, fetched_at=at)

    @protected.get("/movers")
    async def movers(
        request: Request,
        response: Response,
        kind: Annotated[Literal["gainers", "losers"], Query(alias="type")] = "gainers",
        by: Literal["group", "index", "all"] = "group",
        name: Annotated[str | None, Query(max_length=80)] = None,
        pct_change: Literal["all", "10", "5", "2", "0"] = "all",
    ) -> Movers:
        data, at = await cached(
            request,
            response,
            "movers",
            (kind, by, (name or "").upper(), pct_change),
            lambda: client.movers(kind, by, name, pct_change),
        )
        return Movers(type=kind, by=by, count=len(data), data=data, fetched_at=at)

    app.include_router(router, prefix=prefix)
    app.include_router(protected, prefix=prefix)
    return app


app = create_app()
