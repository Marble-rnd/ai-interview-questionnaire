"""Contracts between the Answers service and the world around it.

FIXED = owned by another team or a vendor. You can't change it.
YOURS = you may change it (add keys, change shapes) if your design needs it.

The tests drive the service only through the `AnswersService` methods and read it
only through `get_client_view` / `get_attorney_view`. Keep those working.

Messages are plain dicts (TypedDicts) so you can add keys where a contract is YOURS.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal, NotRequired, Protocol, TypedDict

CaseId = str
QuestionId = str
AnswerValue = str | int | float | None

# ---------------------------------------------------------------------------
# Client app -> Answers service (over a mobile network: delayed, reordered, retried)
# ---------------------------------------------------------------------------


class AutoSaveRequest(TypedDict):
    """YOURS. Sent by the client app once per field change, after a short debounce.

    Today the app sends only case_id, question_id and value (see client_app.py).
    The client app is ours, so you may add keys to this request.
    """

    case_id: CaseId
    question_id: QuestionId
    value: AnswerValue


class SubmitRequest(TypedDict):
    """YOURS. Sent when the client taps "Submit" (first time, or after fixing sent-back answers)."""

    case_id: CaseId


class WriteResult(TypedDict):
    ok: bool
    error: NotRequired[str]


# ---------------------------------------------------------------------------
# AI extractor -> Answers service (callback; slow, can repeat, can arrive late)
# ---------------------------------------------------------------------------


class Suggestion(TypedDict):
    question_id: QuestionId
    value: AnswerValue
    confidence: float  # 0..1
    evidence: str  # where in the document the value came from, for the attorney


class ExtractionCallback(TypedDict):
    """FIXED. The AI team's extractor reads a document the client uploaded and calls back."""

    extraction_id: str  # one per extraction job; a retried callback carries the same id
    case_id: CaseId
    document_id: str
    document_name: str
    completed_at: str  # ISO time the extractor finished
    suggestions: list[Suggestion]


# ---------------------------------------------------------------------------
# Attorney portal -> Answers service (direct API calls)
# ---------------------------------------------------------------------------


class AttorneyEditRequest(TypedDict):
    """YOURS. The attorney fixes an answer directly."""

    case_id: CaseId
    attorney_id: str
    question_id: QuestionId
    value: AnswerValue


class SendBackRequest(TypedDict):
    """YOURS. The attorney asks the client to fix specific answers."""

    case_id: CaseId
    attorney_id: str
    question_ids: list[QuestionId]
    note: str


# ---------------------------------------------------------------------------
# Answers service <-> Drafting service (async: 1-2 minutes, callbacks repeat or reorder)
# ---------------------------------------------------------------------------


class DraftRequest(TypedDict):
    """FIXED. What you send to the drafting service."""

    case_id: CaseId
    answers: dict[QuestionId, AnswerValue]  # missing questions render as blank
    metadata: NotRequired[dict[str, str]]  # echoed back in the callback


class DraftAccepted(TypedDict):
    """FIXED. Returned at once when the drafting service accepts a request."""

    draft_request_id: str


class DraftDocument(TypedDict):
    name: str  # e.g. "FL-100", "FL-150"
    text: str


class DraftCallback(TypedDict):
    """FIXED. Called back 1-2 minutes later. Can be delivered more than once and out of order."""

    draft_request_id: str
    case_id: CaseId
    completed_at: str
    documents: list[DraftDocument]
    metadata: NotRequired[dict[str, str]]


class DraftingClient(Protocol):
    """FIXED. Client for the drafting service."""

    def request_draft(self, request: DraftRequest) -> DraftAccepted: ...


class AttorneyNotifier(Protocol):
    """FIXED. Tells the attorney a draft is ready to review ("draft ready" email/push)."""

    def draft_ready(self, *, case_id: CaseId, draft_request_id: str) -> None: ...


# ---------------------------------------------------------------------------
# Time
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class TimerHandle:
    id: int


class Clock(Protocol):
    """FIXED. Use this for the current time and for any timer (debounce, batching).

    Do not use time.time(), threading.Timer or asyncio sleeps in the service: tests run
    on a virtual clock, and real timers never fire in them. Times are in milliseconds.
    """

    def now(self) -> float: ...
    def now_iso(self) -> str: ...
    def set_timeout(self, fn: Callable[[], None], ms: float) -> TimerHandle: ...
    def clear_timeout(self, handle: TimerHandle) -> None: ...


# ---------------------------------------------------------------------------
# The questionnaire
# ---------------------------------------------------------------------------


class Question(TypedDict):
    id: QuestionId
    label: str
    type: Literal["text", "date", "money", "choice"]
    options: NotRequired[list[str]]
    form: Literal["FL-100", "FL-150"]  # which court form the answer feeds


class Questionnaire(TypedDict):
    id: str
    version: int
    title: str
    questions: list[Question]


# ---------------------------------------------------------------------------
# Read models. The tests read these. You may add keys; keep these ones.
# ---------------------------------------------------------------------------

QuestionnaireStatus = Literal[
    "in_progress",  # the client is still filling the questionnaire
    "submitted",  # the client submitted; answers are read-only for the client
    "changes_requested",  # the attorney sent some answers back; only those are editable
]


class ChangesRequested(TypedDict):
    question_ids: list[QuestionId]
    note: str


class ClientView(TypedDict):
    status: QuestionnaireStatus
    answers: dict[QuestionId, AnswerValue]  # current value per answered question
    editable: list[QuestionId]  # questions the client can change right now
    changes_requested: NotRequired[ChangesRequested]  # present when status is changes_requested


class AttorneyDraft(TypedDict):
    draft_request_id: str
    documents: list[DraftDocument]
    is_current: bool  # True only if this draft was built from exactly the answers shown


class AttorneyView(TypedDict):
    status: QuestionnaireStatus
    answers: dict[QuestionId, AnswerValue]
    draft: AttorneyDraft | None  # None until the first draft arrives


# ---------------------------------------------------------------------------
# The service you build
# ---------------------------------------------------------------------------


class AnswersService(Protocol):
    # Client app (via the network)
    def handle_auto_save(self, request: AutoSaveRequest) -> WriteResult: ...
    def handle_submit(self, request: SubmitRequest) -> WriteResult: ...

    # AI extractor callback
    def handle_extraction_callback(self, callback: ExtractionCallback) -> None: ...

    # Attorney portal
    def attorney_edit(self, request: AttorneyEditRequest) -> WriteResult: ...
    def send_back(self, request: SendBackRequest) -> WriteResult: ...

    # Drafting service callback
    def handle_draft_callback(self, callback: DraftCallback) -> None: ...

    # Reads
    def get_client_view(self, case_id: CaseId) -> ClientView: ...
    def get_attorney_view(self, case_id: CaseId) -> AttorneyView: ...


@dataclass
class ServiceDeps:
    clock: Clock
    drafting: DraftingClient
    notifier: AttorneyNotifier
    questionnaire: Questionnaire
