"""In-memory TTL cache with request coalescing, and a sliding-window rate limiter.

Everything is lazy: entries are loaded when somebody asks and expire on their
own. Nothing refreshes in the background.
"""

import asyncio
import time
from collections import deque
from collections.abc import Callable
from typing import Any

from cachetools import TTLCache
from starlette.concurrency import run_in_threadpool


class Cache:
    """One TTL bucket per category. Concurrent misses for the same key share a
    single upstream call."""

    def __init__(self, ttls: dict[str, float], maxsize: int = 1024) -> None:
        self._buckets = {name: TTLCache(maxsize=maxsize, ttl=ttl) for name, ttl in ttls.items()}
        self._pending: dict[tuple, asyncio.Task] = {}

    def ttl(self, category: str) -> int:
        return int(self._buckets[category].ttl)

    async def get(self, category: str, key: tuple, loader: Callable[[], Any]) -> tuple[Any, bool]:
        """Returns (value, was_hit). `loader` is synchronous and runs in a thread."""
        bucket = self._buckets[category]
        try:
            return bucket[key], True
        except KeyError:
            pass

        pending_key = (category, key)
        task = self._pending.get(pending_key)
        shared = task is not None
        if task is None:

            async def load() -> Any:
                try:
                    value = await run_in_threadpool(loader)
                    bucket[key] = value
                    return value
                finally:
                    self._pending.pop(pending_key, None)

            task = self._pending[pending_key] = asyncio.create_task(load())
        # shield: one client disconnecting must not cancel the call others await.
        return await asyncio.shield(task), shared


class RateLimiter:
    def __init__(self, limit: int, window_seconds: float = 60.0) -> None:
        self.limit = limit
        self.window = window_seconds
        self._hits: dict[str, deque[float]] = {}

    def check(self, key: str) -> int:
        """Records a hit. Returns 0 if allowed, else seconds until retry."""
        now = time.monotonic()
        if len(self._hits) > 10_000:  # forget idle callers
            self._hits = {k: v for k, v in self._hits.items() if v and now - v[-1] < self.window}
        hits = self._hits.setdefault(key, deque())
        while hits and now - hits[0] >= self.window:
            hits.popleft()
        if len(hits) >= self.limit:
            return max(1, int(self.window - (now - hits[0])) + 1)
        hits.append(now)
        return 0
