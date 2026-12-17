"""The save logic of our client app (mobile and web), reduced to what matters here.

YOURS: this is our own app, so you may change what it sends (add keys to the
requests, keep local state). Keep the per-field debounce: it is how the real app
behaves, and the tests type with gaps longer than DEBOUNCE_MS to get one save per change.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, Literal, Protocol

from questionnaire.contracts import (
    AnswerValue,
    AutoSaveRequest,
    CaseId,
    Clock,
    QuestionId,
    SubmitRequest,
    TimerHandle,
    WriteResult,
)


class ClientTransport(Protocol):
    def auto_save(self, request: AutoSaveRequest, on_response: Callable[[WriteResult], None]) -> None: ...
    def submit(self, request: SubmitRequest, on_response: Callable[[WriteResult], None]) -> None: ...


class ClientApp:
    DEBOUNCE_MS = 400

    def __init__(self, case_id: CaseId, clock: Clock, transport: ClientTransport) -> None:
        self._case_id = case_id
        self._clock = clock
        self._transport = transport
        self._pending: dict[QuestionId, TimerHandle] = {}
        # Every response the app received, in arrival order (a retried request gets two).
        self.responses: list[dict[str, Any]] = []

    def type(self, question_id: QuestionId, value: AnswerValue) -> None:
        """The client changes a field. One save goes out DEBOUNCE_MS after the last keystroke."""
        previous = self._pending.pop(question_id, None)
        if previous is not None:
            self._clock.clear_timeout(previous)

        def fire() -> None:
            self._pending.pop(question_id, None)
            self._save_now(question_id, value)

        self._pending[question_id] = self._clock.set_timeout(fire, self.DEBOUNCE_MS)

    def submit(self) -> None:
        """The client taps "Submit"."""
        request: SubmitRequest = {"case_id": self._case_id}
        self._transport.submit(request, lambda result: self._record("submit", None, result))

    def _save_now(self, question_id: QuestionId, value: AnswerValue) -> None:
        request: AutoSaveRequest = {"case_id": self._case_id, "question_id": question_id, "value": value}
        self._transport.auto_save(request, lambda result: self._record("autosave", question_id, result))

    def _record(self, kind: Literal["autosave", "submit"], question_id: QuestionId | None, result: WriteResult) -> None:
        self.responses.append({"kind": kind, "question_id": question_id, "result": result})
