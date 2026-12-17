"""Fake drafting service (the real one fills the court forms, e.g. FL-100 and FL-150).

`request_draft` returns at once with a draft_request_id. The documents arrive later
through the callback. Each request gets a callback plan: delays (ms after the request).
  [90_000]          one callback after 90 s (the default)
  [60_000, 61_000]  the same callback delivered twice
Tests set plans with `plan()`, in request order.
"""

from __future__ import annotations

import copy
from collections.abc import Callable
from typing import Any

from questionnaire.contracts import (
    AnswerValue,
    DraftAccepted,
    DraftCallback,
    DraftDocument,
    DraftRequest,
    Questionnaire,
    QuestionId,
)
from questionnaire.harness.clock import VirtualClock


class FakeDraftingService:
    def __init__(self, clock: VirtualClock, questionnaire: Questionnaire) -> None:
        self._clock = clock
        self._questionnaire = questionnaire
        self._plans: list[list[float]] = []
        self._deliver: Callable[[DraftCallback], None] | None = None
        self._counter = 0
        self.default_callback_delays_ms: list[float] = [90_000]
        self.requests: list[dict[str, Any]] = []

    def connect(self, deliver: Callable[[DraftCallback], None]) -> None:
        self._deliver = deliver

    def plan(self, *plans: list[float]) -> None:
        """Callback plans for the next draft requests, in request order."""
        self._plans.extend(plans)

    def request_draft(self, request: DraftRequest) -> DraftAccepted:
        self._counter += 1
        draft_request_id = f"draft_{self._counter:03d}"
        snapshot = copy.deepcopy(request)
        self.requests.append(
            {"draft_request_id": draft_request_id, "request": snapshot, "requested_at": self._clock.now()}
        )
        plan = self._plans.pop(0) if self._plans else self.default_callback_delays_ms
        for attempt, delay in enumerate(plan):
            label = f"drafting: callback {draft_request_id}{f' (repeat {attempt})' if attempt else ''}"

            def deliver() -> None:
                if self._deliver is None:
                    raise RuntimeError("FakeDraftingService is not connected")
                callback: DraftCallback = {
                    "draft_request_id": draft_request_id,
                    "case_id": snapshot["case_id"],
                    "completed_at": self._clock.now_iso(),
                    "documents": render_draft(snapshot["answers"], self._questionnaire),
                }
                if "metadata" in snapshot:
                    callback["metadata"] = dict(snapshot["metadata"])
                self._deliver(callback)

            self._clock.schedule(delay, label, deliver)
        return {"draft_request_id": draft_request_id}


def render_draft(answers: dict[QuestionId, AnswerValue], questionnaire: Questionnaire) -> list[DraftDocument]:
    """How the drafting service renders answers into documents. Deterministic."""
    documents: list[DraftDocument] = []
    for form in ("FL-100", "FL-150"):
        lines = [f"{form} (INITIAL DRAFT)"]
        for question in questionnaire["questions"]:
            if question["form"] != form:
                continue
            value = answers.get(question["id"])
            shown = "________" if value is None or value == "" else _fmt(value)
            lines.append(f"{question['label']}: {shown}")
        documents.append({"name": form, "text": "\n".join(lines)})
    return documents


def _fmt(value: AnswerValue) -> str:
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)
