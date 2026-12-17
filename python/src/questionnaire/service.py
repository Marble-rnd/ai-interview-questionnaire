"""The Answers service. This is what you build.

Inputs (see contracts.py):
  - client auto-saves and submits, over a network that delays, reorders and retries
  - AI extraction callbacks, slow and sometimes repeated
  - attorney edits and "send back to the client"
  - drafting callbacks, 1-2 minutes after each request, sometimes repeated or out of order

Rules of the harness:
  - Use deps.clock for time and timers (no time.time(), no threads, no asyncio sleeps).
  - Store state however you like (in memory is fine for this exercise).
  - Split this module into several if it helps.
"""

from __future__ import annotations

from questionnaire.contracts import (
    AttorneyEditRequest,
    AttorneyView,
    AutoSaveRequest,
    CaseId,
    ClientView,
    DraftCallback,
    ExtractionCallback,
    SendBackRequest,
    ServiceDeps,
    SubmitRequest,
    WriteResult,
)


class AnswersServiceImpl:
    def __init__(self, deps: ServiceDeps) -> None:
        self.deps = deps

    # Client app (via the network)
    def handle_auto_save(self, request: AutoSaveRequest) -> WriteResult:
        raise NotImplementedError("handle_auto_save is not implemented yet")

    def handle_submit(self, request: SubmitRequest) -> WriteResult:
        raise NotImplementedError("handle_submit is not implemented yet")

    # AI extractor callback
    def handle_extraction_callback(self, callback: ExtractionCallback) -> None:
        raise NotImplementedError("handle_extraction_callback is not implemented yet")

    # Attorney portal
    def attorney_edit(self, request: AttorneyEditRequest) -> WriteResult:
        raise NotImplementedError("attorney_edit is not implemented yet")

    def send_back(self, request: SendBackRequest) -> WriteResult:
        raise NotImplementedError("send_back is not implemented yet")

    # Drafting service callback
    def handle_draft_callback(self, callback: DraftCallback) -> None:
        raise NotImplementedError("handle_draft_callback is not implemented yet")

    # Reads
    def get_client_view(self, case_id: CaseId) -> ClientView:
        raise NotImplementedError("get_client_view is not implemented yet")

    def get_attorney_view(self, case_id: CaseId) -> AttorneyView:
        raise NotImplementedError("get_attorney_view is not implemented yet")


def create_answers_service(deps: ServiceDeps) -> AnswersServiceImpl:
    return AnswersServiceImpl(deps)
