from __future__ import annotations

"""
Security Utilities: Thread-Safe Sliding-Window Rate Limiter for Universal APIs.
"""

import threading
import time
from collections import defaultdict, deque
from typing import Deque, Dict

from fastapi import HTTPException, Request, status


class SlidingWindowRateLimiter:
    def __init__(self, max_requests: int = 120, window_seconds: float = 60.0) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._lock = threading.Lock()
        self._buckets: Dict[str, Deque[float]] = defaultdict(deque)

    def check(self, key: str) -> None:
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            q = self._buckets[key]
            while q and q[0] < cutoff:
                q.popleft()
            if len(q) >= self.max_requests:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Rate limit exceeded. Please retry shortly.",
                    headers={"Retry-After": str(int(self.window_seconds))},
                )
            q.append(now)


api_rate_limiter = SlidingWindowRateLimiter(max_requests=240, window_seconds=60.0)
auth_rate_limiter = SlidingWindowRateLimiter(max_requests=60, window_seconds=60.0)


def rate_limit_dependency(request: Request) -> None:
    client_host = request.client.host if request.client else "unknown"
    api_rate_limiter.check(f"{client_host}:{request.url.path}")
