"""Fake AI extractor.

It reads a document the client uploaded and calls back with suggested answers.
Slow (tens of seconds to minutes), and its callbacks can repeat.

  ai.extract("doc_payslip_2026_09_05")                    one callback after 45 s
  ai.extract("doc_payslip_2026_09_05", [30_000, 95_000])  the same callback twice
"""

from __future__ import annotations

import copy
from collections.abc import Callable

from questionnaire.contracts import ExtractionCallback
from questionnaire.harness.clock import VirtualClock
from questionnaire.harness.data import CaseData


class FakeAiExtractor:
    def __init__(
        self,
        clock: VirtualClock,
        case_data: CaseData,
        deliver: Callable[[ExtractionCallback], None],
    ) -> None:
        self._clock = clock
        self._case = case_data
        self._deliver = deliver
        self._counter = 0
        self.callbacks: list[ExtractionCallback] = []

    def extract(self, document_id: str, delays_ms: list[float] | None = None) -> str:
        document = next((d for d in self._case.documents if d["documentId"] == document_id), None)
        if document is None:
            known = ", ".join(d["documentId"] for d in self._case.documents)
            raise ValueError(f"Unknown document {document_id}. Known: {known}")
        self._counter += 1
        extraction_id = f"extraction_{self._counter:03d}"
        for attempt, delay in enumerate(delays_ms or [45_000]):
            label = (
                f"ai: callback {extraction_id} for {document['documentName']}"
                f"{f' (repeat {attempt})' if attempt else ''}"
            )

            def deliver() -> None:
                callback: ExtractionCallback = {
                    "extraction_id": extraction_id,
                    "case_id": self._case.case_id,
                    "document_id": document["documentId"],
                    "document_name": document["documentName"],
                    "completed_at": self._clock.now_iso(),
                    "suggestions": [
                        {
                            "question_id": s["questionId"],
                            "value": s["value"],
                            "confidence": s["confidence"],
                            "evidence": s["evidence"],
                        }
                        for s in document["extraction"]
                    ],
                }
                self.callbacks.append(callback)
                self._deliver(copy.deepcopy(callback))

            self._clock.schedule(delay, label, deliver)
        return extraction_id
