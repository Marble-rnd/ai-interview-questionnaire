import { readFileSync } from 'node:fs';
import type { AnswerValue, Questionnaire, QuestionId } from '../contracts.js';

export interface CaseData {
  caseId: string;
  summary: string;
  people: {
    client: { id: string; name: string };
    opposingParty: { name: string };
    child: { name: string };
    attorney: { id: string; name: string };
  };
  court: string;
  answersAsFiled: Record<QuestionId, AnswerValue>;
  documents: Array<{
    documentId: string;
    documentName: string;
    uploadedAt: string;
    /** Path under data/ to the real file, or null if it is not in the data set. Context only. */
    file: string | null;
    extraction: Array<{ questionId: QuestionId; value: AnswerValue; confidence: number; evidence: string }>;
  }>;
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), 'utf8')) as T;
}

export function loadQuestionnaire(): Questionnaire {
  return readJson<Questionnaire>('../../../data/questionnaire.json');
}

export function loadCase(): CaseData {
  return readJson<CaseData>('../../../data/case-lindqvist.json');
}
