import type { AnswerValue, QuestionId } from '../src/contracts.js';
import type { World } from '../src/harness/world.js';

/** Gap between two fields the client fills. Longer than the app's debounce. */
export const TYPING_GAP_MS = 1_000;

/** The client fills the questionnaire, one field at a time. */
export async function fillQuestionnaire(
  w: World,
  answers: Record<QuestionId, AnswerValue> = w.caseData.answersAsFiled,
): Promise<void> {
  for (const [questionId, value] of Object.entries(answers)) {
    w.client.type(questionId, value);
    await w.advance(TYPING_GAP_MS);
  }
}

/** The case's real answers without some questions (the client skipped them). */
export function answersWithout(w: World, ...skip: QuestionId[]): Record<QuestionId, AnswerValue> {
  return Object.fromEntries(
    Object.entries(w.caseData.answersAsFiled).filter(([questionId]) => !skip.includes(questionId)),
  );
}

/** The real answers with some values replaced. */
export function answersWith(
  w: World,
  overrides: Record<QuestionId, AnswerValue>,
): Record<QuestionId, AnswerValue> {
  return { ...w.caseData.answersAsFiled, ...overrides };
}

/** Move time forward until the service has sent `count` draft requests (batching is allowed). */
export async function waitForDraftRequests(w: World, count: number, maxMs = 60_000): Promise<void> {
  for (let waited = 0; w.drafting.requests.length < count; waited += 1_000) {
    if (waited >= maxMs) {
      throw new Error(
        `Expected ${count} draft request(s) within ${maxMs / 1000}s, saw ${w.drafting.requests.length}`,
      );
    }
    await w.advance(1_000);
  }
}

/** The attorney's draft, checked to be current and built from the answers on screen. */
export async function expectCurrentDraftMatchesAnswers(w: World): Promise<string> {
  const view = await w.attorney.view();
  if (!view.draft) throw new Error('Expected the attorney to see a draft, but there is none');
  if (!view.draft.isCurrent) {
    throw new Error(`Expected draft ${view.draft.draftRequestId} to be current, but isCurrent=false`);
  }
  const expected = JSON.stringify(w.render(view.answers));
  if (JSON.stringify(view.draft.documents) !== expected) {
    throw new Error(
      `Draft ${view.draft.draftRequestId} does not match the answers on screen.\n` +
        `Answers: ${JSON.stringify(view.answers)}\nDraft:   ${JSON.stringify(view.draft.documents)}`,
    );
  }
  return view.draft.draftRequestId;
}
