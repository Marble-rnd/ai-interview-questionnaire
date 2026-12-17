"""Fake mobile network between the client app and the Answers service.

Every request gets a delivery plan: a list of delays (ms after sending).
  [40]        delivered once, after 40 ms (the default)
  [900]       delivered once, slowly; a later request can overtake it
  [40, 3000]  delivered twice: the app timed out and retried the same request

Tests set plans with `plan()`. Requests without a plan use `[default_latency_ms]`.
Each delivery gets its own copy of the body, as it would on the wire.
"""

from __future__ import annotations

import copy
from collections.abc import Callable
from typing import Any

from questionnaire.harness.clock import VirtualClock


class FakeNetwork:
    def __init__(self, clock: VirtualClock) -> None:
        self._clock = clock
        self._plans: list[list[float]] = []
        self.default_latency_ms: float = 40
        self.sent: list[dict[str, Any]] = []

    def plan(self, *plans: list[float]) -> None:
        """Delivery plans for the next requests, in send order."""
        self._plans.extend(plans)

    def send(
        self,
        kind: str,
        body: Any,
        handler: Callable[[Any], Any],
        on_response: Callable[[Any], None],
    ) -> None:
        plan = self._plans.pop(0) if self._plans else [self.default_latency_ms]
        self.sent.append({"kind": kind, "body": copy.deepcopy(body), "plan": plan})
        for attempt, delay in enumerate(plan):
            label = f"network: {kind} {_describe(body)}{f' (retry {attempt})' if attempt else ''}"

            def deliver(wire_copy: Any = copy.deepcopy(body)) -> None:
                on_response(handler(wire_copy))

            self._clock.schedule(delay, label, deliver)


def _describe(body: Any) -> str:
    if isinstance(body, dict) and "question_id" in body:
        return f"{body['question_id']}={body.get('value')!r}"
    return ""
