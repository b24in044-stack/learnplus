import asyncio
import time
from collections import defaultdict, deque
from uuid import UUID


class UserRateLimiter:
    def __init__(self, limit: int, window_seconds: int = 60) -> None:
        self._limit = limit
        self._window_seconds = window_seconds
        self._events: dict[UUID, deque[float]] = defaultdict(deque)
        self._lock = asyncio.Lock()

    async def allow(self, user_id: UUID) -> bool:
        now = time.monotonic()
        async with self._lock:
            events = self._events[user_id]
            while events and now - events[0] >= self._window_seconds:
                events.popleft()
            if len(events) >= self._limit:
                return False
            events.append(now)
            return True


class PilotAdmission:
    def __init__(self, concurrent: int, per_minute: int) -> None:
        self._concurrent = concurrent
        self._per_minute = per_minute
        self._events: deque[tuple[float, UUID]] = deque()
        self._active: set[UUID] = set()

    def admit(self, actor: UUID) -> tuple[str, int] | None:
        now = time.monotonic()
        while self._events and now - self._events[0][0] >= 60:
            self._events.popleft()
        if actor in self._active:
            return "You already have an AI request in progress. Wait for it to finish.", 5
        if self._per_minute and sum(uid == actor for _, uid in self._events) >= min(2, self._per_minute):
            return "You reached your pilot AI allowance. Please wait before trying again.", 60
        if self._per_minute and len(self._events) >= self._per_minute:
            return "The pilot AI service reached its request limit. Please try again in one minute.", 60
        if self._concurrent and len(self._active) >= self._concurrent:
            return "The pilot AI service is busy. Please try again in a few seconds.", 5
        self._active.add(actor)
        if self._per_minute:
            self._events.append((now, actor))
        return None

    def release(self, actor: UUID) -> None:
        self._active.discard(actor)
