"""Loads the shared case data from ../../../../data (the repo's data/ folder)."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from questionnaire.contracts import AnswerValue, Questionnaire, QuestionId

DATA_DIR = Path(__file__).resolve().parents[4] / "data"


@dataclass(frozen=True)
class CaseData:
    case_id: str
    summary: str
    people: dict[str, Any]
    court: str
    answers_as_filed: dict[QuestionId, AnswerValue]
    documents: list[dict[str, Any]]

    @property
    def attorney_id(self) -> str:
        return str(self.people["attorney"]["id"])


def load_questionnaire() -> Questionnaire:
    return json.loads((DATA_DIR / "questionnaire.json").read_text())


def load_case() -> CaseData:
    raw = json.loads((DATA_DIR / "case-lindqvist.json").read_text())
    return CaseData(
        case_id=raw["caseId"],
        summary=raw["summary"],
        people=raw["people"],
        court=raw["court"],
        answers_as_filed=raw["answersAsFiled"],
        documents=raw["documents"],
    )
