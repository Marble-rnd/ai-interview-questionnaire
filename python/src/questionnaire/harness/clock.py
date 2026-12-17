"""A virtual clock with an event queue.

Nothing happens until a test calls `advance(ms)` or `settle()`. Events run in time
order (ties: in the order they were scheduled), so every test run is the same.

Harness code only. The service sees it through the `Clock` protocol.
"""

from __future__ import annotations

import heapq
from collections.abc import Callable
from datetime import UTC, datetime

from questionnaire.contracts import TimerHandle

STORY_START = datetime(2026, 9, 6, 21, 0, tzinfo=UTC).timestamp() * 1000


class VirtualClock:
    def __init__(self, start: float = STORY_START) -> None:
        self._now = start
        self._next_id = 1
        self._queue: list[tuple[float, int, str, Callable[[], None]]] = []
        self._cancelled: set[int] = set()
        self._after_each: list[Callable[[str], None]] = []
        self.log: list[str] = []

    # --- Clock protocol (what the service uses) ---------------------------------

    def now(self) -> float:
        return self._now

    def now_iso(self) -> str:
        return datetime.fromtimestamp(self._now / 1000, tz=UTC).isoformat(timespec="milliseconds")

    def set_timeout(self, fn: Callable[[], None], ms: float) -> TimerHandle:
        return self.schedule(max(0.0, ms), "service timer", fn)

    def clear_timeout(self, handle: TimerHandle) -> None:
        self._cancelled.add(handle.id)

    # --- harness ----------------------------------------------------------------

    def stamp(self) -> str:
        """Seconds since the story started, for readable logs."""
        return f"t+{(self._now - STORY_START) / 1000:.1f}s"

    def schedule(self, ms: float, label: str, fn: Callable[[], None]) -> TimerHandle:
        event_id = self._next_id
        self._next_id += 1
        heapq.heappush(self._queue, (self._now + ms, event_id, label, fn))
        return TimerHandle(event_id)

    def after_each_event(self, hook: Callable[[str], None]) -> None:
        """Called after every event, e.g. to check invariants."""
        self._after_each.append(hook)

    def advance(self, ms: float) -> None:
        """Run every event due in the next `ms` of virtual time, then move the clock there."""
        until = self._now + ms
        while self._queue and self._queue[0][0] <= until:
            self._run_next()
        self._now = max(self._now, until)

    def settle(self, max_events: int = 5_000) -> None:
        """Run events until nothing is left (timers, deliveries, callbacks)."""
        count = 0
        while self._queue:
            count += 1
            if count > max_events:
                raise RuntimeError(
                    f"settle(): more than {max_events} events. Is a timer rescheduling itself forever?"
                )
            self._run_next()

    def _run_next(self) -> None:
        at, event_id, label, fn = heapq.heappop(self._queue)
        if event_id in self._cancelled:
            self._cancelled.discard(event_id)
            return
        self._now = max(self._now, at)
        self.log.append(f"{self.stamp()} {label}")
        fn()
        for hook in self._after_each:
            hook(label)
