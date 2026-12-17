"""The happy paths. No races here: every message arrives once, in order.

These start red because src/questionnaire/service.py is not implemented yet.
"""

from __future__ import annotations

from helpers import answers_with, answers_without, expect_current_draft_matches_answers, fill_questionnaire

from questionnaire.harness.world import World


def test_saves_the_client_answers_and_shows_them_to_the_client_and_the_attorney(w: World) -> None:
    fill_questionnaire(w)
    w.settle()

    client_view = w.client_view()
    assert client_view["status"] == "in_progress"
    assert client_view["answers"] == w.case_data.answers_as_filed
    assert sorted(client_view["editable"]) == sorted(q["id"] for q in w.questionnaire["questions"])

    attorney_view = w.attorney.view()
    assert attorney_view["answers"] == w.case_data.answers_as_filed
    assert attorney_view["draft"] is None
    assert w.drafting.requests == []


def test_submit_returns_at_once_the_draft_arrives_later_and_the_attorney_is_told_once(w: World) -> None:
    fill_questionnaire(w)
    w.client.submit()
    w.advance(1_000)

    assert [r["result"] for r in w.client.responses if r["kind"] == "submit"] == [{"ok": True}]
    assert w.attorney.view()["status"] == "submitted"
    assert w.attorney.view()["draft"] is None

    w.settle()

    assert len(w.drafting.requests) == 1
    draft_id = expect_current_draft_matches_answers(w)
    assert [n["draft_request_id"] for n in w.notices] == [draft_id]


def test_after_submit_the_client_can_no_longer_change_answers(w: World) -> None:
    fill_questionnaire(w)
    w.client.submit()
    w.settle()

    w.client.type("employerName", "Some Other Employer")
    w.settle()

    last = w.client.responses[-1]
    assert last["kind"] == "autosave"
    assert last["result"]["ok"] is False
    client_view = w.client_view()
    assert client_view["editable"] == []
    assert client_view["answers"]["employerName"] == "Riverbend Family Clinic"


def test_the_attorney_sends_an_answer_back_the_client_fixes_only_that_one_and_resubmits(w: World) -> None:
    # The client transposed two digits.
    fill_questionnaire(w, answers_with(w, monthlyGrossIncome=9630))
    w.client.submit()
    w.settle()

    w.attorney.send_back(["monthlyGrossIncome"], "Your payslips show about $9,360 a month. Please check.")
    asked = w.client_view()
    assert asked["status"] == "changes_requested"
    assert asked["editable"] == ["monthlyGrossIncome"]
    assert asked.get("changes_requested", {}).get("question_ids") == ["monthlyGrossIncome"]

    w.client.type("employerName", "Some Other Employer")
    w.advance(1_000)
    assert w.client.responses[-1]["result"]["ok"] is False

    w.client.type("monthlyGrossIncome", 9360)
    w.advance(1_000)
    assert w.client.responses[-1]["result"]["ok"] is True

    w.client.submit()
    w.settle()

    view = w.attorney.view()
    assert view["status"] == "submitted"
    assert view["answers"] == w.case_data.answers_as_filed
    expect_current_draft_matches_answers(w)
    assert len(w.drafting.requests) >= 2


def test_an_attorney_edit_changes_the_answer_and_leads_to_a_new_draft(w: World) -> None:
    fill_questionnaire(w, answers_without(w, "otherPartyMonthlyIncome"))
    w.client.submit()
    w.settle()

    result = w.attorney.edit("otherPartyMonthlyIncome", 19496.53)
    assert result == {"ok": True}
    w.settle()

    assert w.attorney.view()["answers"] == w.case_data.answers_as_filed
    expect_current_draft_matches_answers(w)
    assert len(w.drafting.requests) == 2


def test_ai_suggestions_fill_empty_answers_and_the_client_can_change_them(w: World) -> None:
    w.ai.extract("doc_payslip_2026_09_05", [30_000])
    w.advance(31_000)

    prefilled = w.client_view()
    assert prefilled["answers"]["employerName"] == "RIVERBEND FAMILY CLINIC"
    assert prefilled["answers"]["monthlyGrossIncome"] == 8967

    w.client.type("employerName", "Riverbend Family Clinic")
    w.settle()

    view = w.client_view()
    assert view["answers"]["employerName"] == "Riverbend Family Clinic"
    assert view["answers"]["monthlyGrossIncome"] == 8967
