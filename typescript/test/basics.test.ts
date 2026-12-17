import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorld, type World } from '../src/harness/world.js';
import {
  answersWith,
  answersWithout,
  expectCurrentDraftMatchesAnswers,
  fillQuestionnaire,
} from './helpers.js';

/**
 * The happy paths. No races here: every message arrives once, in order.
 * These start red because src/service.ts is not implemented yet.
 */

let w: World;
beforeEach(async () => {
  w = await createWorld();
});
afterEach(async () => {
  await w.close();
  expect(w.violations, 'invariant violations').toEqual([]);
});

describe('basics', () => {
  it('saves the client answers and shows them to the client and the attorney', async () => {
    await fillQuestionnaire(w);
    await w.settle();

    const clientView = await w.clientView();
    expect(clientView.status).toBe('in_progress');
    expect(clientView.answers).toEqual(w.caseData.answersAsFiled);
    expect([...clientView.editable].sort()).toEqual(w.questionnaire.questions.map((q) => q.id).sort());

    const attorneyView = await w.attorney.view();
    expect(attorneyView.answers).toEqual(w.caseData.answersAsFiled);
    expect(attorneyView.draft).toBeNull();
    expect(w.drafting.requests).toHaveLength(0);
  });

  it('submit returns at once; the draft arrives later and the attorney is told once', async () => {
    await fillQuestionnaire(w);
    w.client.submit();
    await w.advance(1_000);

    expect(w.client.responses.filter((r) => r.kind === 'submit').map((r) => r.result)).toEqual([{ ok: true }]);
    expect((await w.attorney.view()).status).toBe('submitted');
    expect((await w.attorney.view()).draft).toBeNull();

    await w.settle();

    expect(w.drafting.requests).toHaveLength(1);
    const draftId = await expectCurrentDraftMatchesAnswers(w);
    expect(w.notices.map((n) => n.draftRequestId)).toEqual([draftId]);
  });

  it('after submit the client can no longer change answers', async () => {
    await fillQuestionnaire(w);
    w.client.submit();
    await w.settle();

    w.client.type('employerName', 'Some Other Employer');
    await w.settle();

    const last = w.client.responses.at(-1);
    expect(last?.kind).toBe('autosave');
    expect(last?.result.ok).toBe(false);
    const clientView = await w.clientView();
    expect(clientView.editable).toEqual([]);
    expect(clientView.answers.employerName).toBe('Riverbend Family Clinic');
  });

  it('the attorney sends an answer back; the client can fix only that one and resubmits', async () => {
    // The client transposed two digits.
    await fillQuestionnaire(w, answersWith(w, { monthlyGrossIncome: 9630 }));
    w.client.submit();
    await w.settle();

    await w.attorney.sendBack(['monthlyGrossIncome'], 'Your payslips show about $9,360 a month. Please check.');
    const asked = await w.clientView();
    expect(asked.status).toBe('changes_requested');
    expect(asked.editable).toEqual(['monthlyGrossIncome']);
    expect(asked.changesRequested?.questionIds).toEqual(['monthlyGrossIncome']);

    w.client.type('employerName', 'Some Other Employer');
    await w.advance(1_000);
    expect(w.client.responses.at(-1)?.result.ok).toBe(false);

    w.client.type('monthlyGrossIncome', 9360);
    await w.advance(1_000);
    expect(w.client.responses.at(-1)?.result.ok).toBe(true);

    w.client.submit();
    await w.settle();

    const view = await w.attorney.view();
    expect(view.status).toBe('submitted');
    expect(view.answers).toEqual(w.caseData.answersAsFiled);
    await expectCurrentDraftMatchesAnswers(w);
    expect(w.drafting.requests.length).toBeGreaterThanOrEqual(2);
  });

  it('an attorney edit changes the answer and leads to a new draft', async () => {
    await fillQuestionnaire(w, answersWithout(w, 'otherPartyMonthlyIncome'));
    w.client.submit();
    await w.settle();

    const result = await w.attorney.edit('otherPartyMonthlyIncome', 19496.53);
    expect(result).toEqual({ ok: true });
    await w.settle();

    const view = await w.attorney.view();
    expect(view.answers).toEqual(w.caseData.answersAsFiled);
    await expectCurrentDraftMatchesAnswers(w);
    expect(w.drafting.requests).toHaveLength(2);
  });

  it('AI suggestions fill empty answers, and the client can change them', async () => {
    w.ai.extract('doc_payslip_2026_09_05', [30_000]);
    await w.advance(31_000);

    const prefilled = await w.clientView();
    expect(prefilled.answers.employerName).toBe('RIVERBEND FAMILY CLINIC');
    expect(prefilled.answers.monthlyGrossIncome).toBe(8967);

    w.client.type('employerName', 'Riverbend Family Clinic');
    await w.settle();

    const view = await w.clientView();
    expect(view.answers.employerName).toBe('Riverbend Family Clinic');
    expect(view.answers.monthlyGrossIncome).toBe(8967);
  });
});
