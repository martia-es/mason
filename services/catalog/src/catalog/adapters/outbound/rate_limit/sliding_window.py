import math
import threading
import time
from collections import deque
from collections.abc import Callable

from catalog.application.ports.outbound.rate_limiter import RateDecision

SWEEP_EVERY = 1000


class SlidingWindowRateLimiter:
    """In-process limiter (one window of 60s). Not shared across instances."""

    def __init__(self, clock: Callable[[], float] = time.monotonic, window_s: float = 60.0) -> None:
        self._clock = clock
        self._window = window_s
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()
        self._calls = 0

    def hit(self, key: str, limit_per_minute: int) -> RateDecision:
        with self._lock:
            now = self._clock()
            self._calls += 1
            if self._calls % SWEEP_EVERY == 0:
                self._sweep(now)
            q = self._hits.setdefault(key, deque())
            while q and now - q[0] >= self._window:
                q.popleft()
            if len(q) >= limit_per_minute:
                return RateDecision(False, max(1, math.ceil(self._window - (now - q[0]))))
            q.append(now)
            return RateDecision(True)

    def _sweep(self, now: float) -> None:
        for key in list(self._hits):
            q = self._hits[key]
            while q and now - q[0] >= self._window:
                q.popleft()
            if not q:
                del self._hits[key]
