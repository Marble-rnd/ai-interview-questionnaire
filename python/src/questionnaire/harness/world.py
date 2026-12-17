"""Everything wired together for tests.

  client app --(fake network)--> Answers service <--(callbacks)-- fake AI extractor
  attorney ----(direct calls)--> Answers service --(requests)---> fake drafting service
                                                 --(notices)---> fake attorney notifier

The world also checks two invariants after every event:
  1. If the attorney view says the draft is current, the draft matches the answers shown.
  2. A "draft ready" notice is only sent for the draft the attorney sees, while it is current.
"""

from __future__ import annotations

import itertools
import os
import secrets
from collections.abc import Callable
from typing import Any

from questionnaire.client_app import ClientApp
from questionnaire.contracts import (
    AnswerValue,
    AttorneyView,
    AutoSaveRequest,
    ClientView,
    DraftDocument,
    QuestionId,
    ServiceDeps,
    SubmitRequest,
    WriteResult,
)
from questionnaire.harness.ai_extractor import FakeAiExtractor
from questionnaire.harness.clock import VirtualClock
from questionnaire.harness.data import load_case, load_questionnaire
from questionnaire.harness.drafting import FakeDraftingService, render_draft
from questionnaire.harness.network import FakeNetwork
from questionnaire.service import create_answers_service


_world_counter = itertools.count(1)


class _Notifier:
    def __init__(self, world: World) -> None:
        self._world = world

    def draft_ready(self, *, case_id: str, draft_request_id: str) -> None:
        w = self._world
        w.notices.append({"case_id": case_id, "draft_request_id": draft_request_id, "at": w.clock.stamp()})
        draft = w.service.get_attorney_view(case_id)["draft"]
        if draft is None or draft["draft_request_id"] != draft_request_id or not draft["is_current"]:
            seen = (
                f"{draft['draft_request_id']} (is_current={draft['is_current']})" if draft else "no draft"
            )
            w.violations.append(
                f'{w.clock.stamp()} "draft ready" sent for {draft_request_id}, but the attorney sees {seen}'
            )


class _Transport:
    def __init__(self, world: World) -> None:
        self._world = world

    def auto_save(self, request: AutoSaveRequest, on_response: Callable[[WriteResult], None]) -> None:
        self._world.network.send("autosave", request, self._world.service.handle_auto_save, on_response)

    def submit(self, request: SubmitRequest, on_response: Callable[[WriteResult], None]) -> None:
        self._world.network.send("submit", request, self._world.service.handle_submit, on_response)


class Attorney:
    def __init__(self, world: World) -> None:
        self._w = world
        self.id = world.case_data.attorney_id

    def edit(self, question_id: QuestionId, value: AnswerValue) -> WriteResult:
        result = self._w.service.attorney_edit(
            {"case_id": self._w.case_id, "attorney_id": self.id, "question_id": question_id, "value": value}
        )
        self._w.check_invariants(f"attorney edit {question_id}")
        return result

    def send_back(self, question_ids: list[QuestionId], note: str) -> WriteResult:
        result = self._w.service.send_back(
            {"case_id": self._w.case_id, "attorney_id": self.id, "question_ids": question_ids, "note": note}
        )
        self._w.check_invariants("attorney send back")
        return result

    def view(self) -> AttorneyView:
        return self._w.service.get_attorney_view(self._w.case_id)


class World:
    def __init__(self, create_service: Callable[[ServiceDeps], Any] | None = None) -> None:
        self.clock = VirtualClock()
        self.questionnaire = load_questionnaire()
        self.case_data = load_case()
        self.case_id = self.case_data.case_id
        self.violations: list[str] = []  # tests expect this to stay empty
        self.notices: list[dict[str, str]] = []  # "draft ready" notices the attorney received

        self.drafting = FakeDraftingService(self.clock, self.questionnaire)
        self.namespace = f"t{os.getpid()}_{next(_world_counter)}_{secrets.token_hex(3)}"
        deps = ServiceDeps(
            clock=self.clock,
            drafting=self.drafting,
            notifier=_Notifier(self),
            questionnaire=self.questionnaire,
            namespace=self.namespace,
        )
        self.service = (create_service or create_answers_service)(deps)
        self.drafting.connect(self.service.handle_draft_callback)

        self.network = FakeNetwork(self.clock)
        self.client = ClientApp(self.case_id, self.clock, _Transport(self))
        self.ai = FakeAiExtractor(self.clock, self.case_data, self.service.handle_extraction_callback)
        self.attorney = Attorney(self)
        self.clock.after_each_event(self.check_invariants)

    def check_invariants(self, after: str) -> None:
        view = self.service.get_attorney_view(self.case_id)
        draft = view["draft"]
        if draft and draft["is_current"] and draft["documents"] != self.render(view["answers"]):
            self.violations.append(
                f'{self.clock.stamp()} after "{after}": draft {draft["draft_request_id"]} is marked '
                "current but was not built from the answers on screen"
            )

    def close(self) -> None:
        """Ends the test: lets the service release what it holds (an optional close())."""
        close = getattr(self.service, "close", None)
        if callable(close):
            close()

    def client_view(self) -> ClientView:
        return self.service.get_client_view(self.case_id)

    def advance(self, ms: float) -> None:
        self.clock.advance(ms)

    def settle(self) -> None:
        self.clock.settle()

    def render(self, answers: dict[QuestionId, AnswerValue]) -> list[DraftDocument]:
        """What the drafting service would render for these answers."""
        return render_draft(answers, self.questionnaire)


def create_world(create_service: Callable[[ServiceDeps], Any] | None = None) -> World:
    return World(create_service)
