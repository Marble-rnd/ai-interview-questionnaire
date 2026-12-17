"""The races. Each one comes from the inputs, not from any particular design:
the network reorders and retries, the AI extractor is slow and repeats itself,
and the drafting service calls back late, twice, or out of order.

Every test also checks the world's invariants (see harness/world.py): the attorney
never sees a draft marked current that doesn't match the answers, and never gets
"draft ready" for a draft that isn't the current one.
"""

from __future__ import annotations

import pytest
from helpers import (
    answers_with,
    answers_without,
    expect_current_draft_matches_answers,
    fill_questionnaire,
    wait_for_draft_requests,
)

from questionnaire.harness.world import World

# --- client auto-save -----------------------------------------------------------


def test_two_saves_of_the_same_answer_arrive_in_reverse_order_the_value_typed_last_is_kept(w: World) -> None:
    # The first save is slow on the mobile network; the second overtakes it.
    w.network.plan([900], [40])
    w.client.type("employerName", "Riverbend Family Clinc")
    w.advance(500)  # debounce fired, the first save is on the wire
    w.client.type("employerName", "Riverbend Family Clinic")
    w.settle()

    assert w.client_view()["answers"]["employerName"] == "Riverbend Family Clinic"


def test_an_old_save_is_retried_after_a_newer_one_the_newer_value_stays(w: World) -> None:
    # The app timed out on the first save and retried it 5 s later.
    w.network.plan([40, 5_000], [40])
    w.client.type("separationDate", "2026-08-03")
    w.advance(1_000)
    w.client.type("separationDate", "2026-08-30")
    w.settle()

    assert w.client_view()["answers"]["separationDate"] == "2026-08-30"


def test_a_retried_old_save_that_lands_after_submit_does_not_change_the_submitted_answers(w: World) -> None:
    fill_questionnaire(w, answers_without(w, "employerName"))
    w.network.plan([40, 20_000], [40])
    w.client.type("employerName", "Riverbend Family Clinc")
    w.advance(1_000)
    w.client.type("employerName", "Riverbend Family Clinic")
    w.advance(1_000)
    w.client.submit()
    w.settle()  # the retry of the typo lands ~20 s later, after submit

    assert w.attorney.view()["answers"]["employerName"] == "Riverbend Family Clinic"
    expect_current_draft_matches_answers(w)


# --- AI extraction --------------------------------------------------------------


def test_an_ai_suggestion_that_arrives_after_the_client_typed_does_not_overwrite_the_client(w: World) -> None:
    w.ai.extract("doc_payslip_2026_09_05", [60_000])
    w.client.type("monthlyGrossIncome", 9360)  # salary, including this year's raise
    w.settle()

    view = w.client_view()
    assert view["answers"]["monthlyGrossIncome"] == 9360
    # The AI still fills what the client left empty.
    assert view["answers"]["employerName"] == "RIVERBEND FAMILY CLINIC"


def test_a_repeated_ai_callback_does_not_undo_the_clients_change_to_a_prefilled_answer(w: World) -> None:
    w.ai.extract("doc_payslip_2026_09_05", [10_000, 120_000])
    w.advance(11_000)
    assert w.client_view()["answers"]["employerName"] == "RIVERBEND FAMILY CLINIC"

    w.client.type("employerName", "Riverbend Family Clinic")
    w.settle()  # the same callback arrives again at 120 s

    assert w.client_view()["answers"]["employerName"] == "Riverbend Family Clinic"


def test_a_late_ai_callback_does_not_overwrite_the_attorneys_edit(w: World) -> None:
    fill_questionnaire(w, answers_without(w, "employerName"))
    w.ai.extract("doc_payslip_2026_09_05", [180_000])  # slow extraction: 3 minutes
    w.client.submit()
    w.advance(100_000)

    w.attorney.edit("employerName", "Riverbend Family Clinic")
    w.settle()

    view = w.attorney.view()
    assert view["answers"]["employerName"] == "Riverbend Family Clinic"
    assert view["answers"]["monthlyGrossIncome"] == 9360
    expect_current_draft_matches_answers(w)


# --- drafting -------------------------------------------------------------------


def test_a_repeated_draft_callback_is_handled_once_one_draft_one_notice(w: World) -> None:
    fill_questionnaire(w)
    w.drafting.plan([60_000, 61_000])
    w.client.submit()
    w.settle()

    draft_id = expect_current_draft_matches_answers(w)
    assert len(w.drafting.requests) == 1
    assert [n["draft_request_id"] for n in w.notices] == [draft_id]


def test_draft_callbacks_arrive_out_of_order_the_attorney_keeps_the_newest_draft(w: World) -> None:
    fill_questionnaire(w, answers_without(w, "otherPartyMonthlyIncome"))
    # The first draft is slow (2 min); the second is fast (30 s) and overtakes it.
    w.drafting.plan([120_000], [30_000])
    w.client.submit()
    wait_for_draft_requests(w, 1)

    w.attorney.edit("otherPartyMonthlyIncome", 19496.53)
    w.settle()

    assert w.attorney.view()["answers"] == w.case_data.answers_as_filed
    draft_id = expect_current_draft_matches_answers(w)
    assert w.notices[-1]["draft_request_id"] == draft_id


def test_answers_change_while_a_draft_is_being_built_it_is_never_shown_as_current_and_a_fresh_one_follows(
    w: World,
) -> None:
    fill_questionnaire(w, answers_without(w, "otherPartyMonthlyIncome"))
    w.client.submit()
    wait_for_draft_requests(w, 1)
    w.advance(30_000)  # the first draft is still being built (90 s)

    w.attorney.edit("otherPartyMonthlyIncome", 19496.53)
    w.settle()

    assert len(w.drafting.requests) >= 2
    assert w.drafting.requests[-1]["request"]["answers"] == w.case_data.answers_as_filed
    expect_current_draft_matches_answers(w)


def test_a_retried_submit_does_not_request_a_second_draft(w: World) -> None:
    fill_questionnaire(w)
    w.network.plan([40, 4_000])  # the submit is delivered twice
    w.client.submit()
    w.settle()

    assert len(w.drafting.requests) == 1
    assert len(w.notices) == 1
    expect_current_draft_matches_answers(w)


# --- send back ------------------------------------------------------------------


def test_the_attorney_edited_an_answer_then_sent_it_back_the_clients_fix_wins(w: World) -> None:
    fill_questionnaire(w, answers_with(w, monthlyGrossIncome=9630))
    w.client.submit()
    w.settle()

    # The attorney first takes the payslip figure, then decides to ask the client.
    w.attorney.edit("monthlyGrossIncome", 8967)
    w.attorney.send_back(["monthlyGrossIncome"], "Your payslip shows $8,967. Is your salary higher?")
    w.client.type("monthlyGrossIncome", 9360)  # yes: the yearly cost-of-living raise
    w.advance(1_000)
    w.client.submit()
    w.settle()

    assert w.attorney.view()["answers"]["monthlyGrossIncome"] == 9360
    expect_current_draft_matches_answers(w)


# --- stretch --------------------------------------------------------------------


@pytest.mark.stretch
def test_stretch_an_answer_the_client_cleared_stays_cleared_when_the_ai_callback_repeats(w: World) -> None:
    w.ai.extract("doc_tax_return_2025", [5_000, 90_000])
    w.advance(6_000)
    assert w.client_view()["answers"]["monthlyGrossIncome"] == 8225.75

    # Last year's wages are not this year's salary. The client clears the field.
    w.client.type("monthlyGrossIncome", None)
    w.settle()

    assert w.client_view()["answers"].get("monthlyGrossIncome") is None


@pytest.mark.stretch
def test_stretch_a_retried_first_submit_that_lands_after_a_send_back_does_not_resubmit(w: World) -> None:
    fill_questionnaire(w)
    w.network.plan([40, 150_000])  # the first submit is retried 2.5 minutes later
    w.client.submit()
    w.advance(100_000)  # the first draft is back

    w.attorney.send_back(["monthlyGrossIncome"], "Please confirm your monthly salary.")
    w.settle()  # the stale retry lands now

    view = w.client_view()
    assert view["status"] == "changes_requested"
    assert view["editable"] == ["monthlyGrossIncome"]
