from __future__ import annotations

from questionnaire.contracts import AnswerValue, QuestionId
from questionnaire.harness.world import World

TYPING_GAP_MS = 1_000  # gap between two fields the client fills; longer than the app's debounce


def fill_questionnaire(w: World, answers: dict[QuestionId, AnswerValue] | None = None) -> None:
    """The client fills the questionnaire, one field at a time."""
    for question_id, value in (answers if answers is not None else w.case_data.answers_as_filed).items():
        w.client.type(question_id, value)
        w.advance(TYPING_GAP_MS)


def answers_without(w: World, *skip: QuestionId) -> dict[QuestionId, AnswerValue]:
    """The case's real answers without some questions (the client skipped them)."""
    return {k: v for k, v in w.case_data.answers_as_filed.items() if k not in skip}


def answers_with(w: World, **overrides: AnswerValue) -> dict[QuestionId, AnswerValue]:
    """The real answers with some values replaced."""
    return {**w.case_data.answers_as_filed, **overrides}


def wait_for_draft_requests(w: World, count: int, max_ms: float = 60_000) -> None:
    """Move time forward until the service has sent `count` draft requests (batching is allowed)."""
    waited = 0.0
    while len(w.drafting.requests) < count:
        if waited >= max_ms:
            raise AssertionError(
                f"Expected {count} draft request(s) within {max_ms / 1000:.0f}s, saw {len(w.drafting.requests)}"
            )
        w.advance(1_000)
        waited += 1_000


def expect_current_draft_matches_answers(w: World) -> str:
    """The attorney's draft, checked to be current and built from the answers on screen."""
    view = w.attorney.view()
    draft = view["draft"]
    assert draft is not None, "Expected the attorney to see a draft, but there is none"
    assert draft["is_current"], f"Expected draft {draft['draft_request_id']} to be current, but is_current=False"
    assert draft["documents"] == w.render(view["answers"]), (
        f"Draft {draft['draft_request_id']} does not match the answers on screen.\n"
        f"Answers: {view['answers']}\nDraft:   {draft['documents']}"
    )
    return draft["draft_request_id"]
