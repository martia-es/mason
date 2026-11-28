import math
import uuid

import redis

from catalog.application.errors import RateLimiterUnavailable
from catalog.application.ports.outbound.rate_limiter import RateDecision

# Sliding window over a sorted set. Runs atomically inside Redis and uses the SERVER clock, so
# several Mason replicas share one counter and clock skew between them does not matter.
_SCRIPT = """
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
local window = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
if redis.call('ZCARD', KEYS[1]) >= limit then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return {0, tonumber(oldest[2]) + window - now}
end
redis.call('ZADD', KEYS[1], now, ARGV[3])
redis.call('PEXPIRE', KEYS[1], window)
return {1, 0}
"""


class RedisRateLimiter:
    """Shared sliding-window limiter. If Redis is unreachable it raises (the proxy fails closed)."""

    def __init__(
        self, client: "redis.Redis", window_s: float = 60.0, prefix: str = "mason:rl:"
    ) -> None:
        self._script = client.register_script(_SCRIPT)
        self._window_ms = int(window_s * 1000)
        self._prefix = prefix

    def hit(self, key: str, limit_per_minute: int) -> RateDecision:
        try:
            allowed, retry_ms = self._script(
                keys=[self._prefix + key],
                args=[self._window_ms, limit_per_minute, uuid.uuid4().hex],
            )
        except redis.RedisError as e:
            raise RateLimiterUnavailable("rate limiter backend unavailable") from e
        if int(allowed) == 1:
            return RateDecision(True)
        return RateDecision(False, max(1, math.ceil(int(retry_ms) / 1000)))
