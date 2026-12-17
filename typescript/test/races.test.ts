import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorld, type World } from '../src/harness/world.js';
import {
  answersWith,
  answersWithout,
  expectCurrentDraftMatchesAnswers,
  fillQuestionnaire,
  waitForDraftRequests,
} from './helpers.js';

/**
 * The races. Each one comes from the inputs, not from any particular design:
 * the network reorders and retries, the AI extractor is slow and repeats itself,
 * and the drafting service calls back late, twice, or out of order.
 *
 * Every test also checks the world's invariants (see src/harness/world.ts):
 * the attorney never sees a draft marked current that doesn't match the answers,
 * and never gets "draft ready" for a draft that isn't the current one.
 */

let w: World;
beforeEach(async () => {
  w = await createWorld();
});
afterEach(async () => {
  await w.close();
  expect(w.violations, 'invariant violations').toEqual([]);
});

describe('client auto-save', () => {
  it('two saves of the same answer arrive in reverse order -> the value typed last is kept', async () => {
    // First save is slow on the mobile network; the second overtakes it.
    w.network.plan([900], [40]);
    w.client.type('employerName', 'Riverbend Family Clinc');
    await w.advance(500); // debounce fired, first save is on the wire
    w.client.type('employerName', 'Riverbend Family Clinic');
    await w.settle();

    expect((await w.clientView()).answers.employerName).toBe('Riverbend Family Clinic');
  });

  it('an old save is retried after a newer one -> the newer value stays', async () => {
    // The app timed out on the first save and retried it 5 s later.
    w.network.plan([40, 5_000], [40]);
    w.client.type('separationDate', '2026-08-03');
    await w.advance(1_000);
    w.client.type('separationDate', '2026-08-30');
    await w.settle();

    expect((await w.clientView()).answers.separationDate).toBe('2026-08-30');
  });

  it('a retried old save that lands after submit does not change the submitted answers', async () => {
    await fillQuestionnaire(w, answersWithout(w, 'employerName'));
    w.network.plan([40, 20_000], [40]);
    w.client.type('employerName', 'Riverbend Family Clinc');
    await w.advance(1_000);
    w.client.type('employerName', 'Riverbend Family Clinic');
    await w.advance(1_000);
    w.client.submit();
    await w.settle(); // the retry of the typo lands ~20 s later, after submit

    expect((await w.attorney.view()).answers.employerName).toBe('Riverbend Family Clinic');
    await expectCurrentDraftMatchesAnswers(w);
  });
});

describe('AI extraction', () => {
  it("an AI suggestion that arrives after the client typed does not overwrite the client's answer", async () => {
    w.ai.extract('doc_payslip_2026_09_05', [60_000]);
    w.client.type('monthlyGrossIncome', 9360); // salary, including this year's raise
    await w.settle();

    const view = await w.clientView();
    expect(view.answers.monthlyGrossIncome).toBe(9360);
    // The AI still fills what the client left empty.
    expect(view.answers.employerName).toBe('RIVERBEND FAMILY CLINIC');
  });

  it("a repeated AI callback does not undo the client's change to a pre-filled answer", async () => {
    w.ai.extract('doc_payslip_2026_09_05', [10_000, 120_000]);
    await w.advance(11_000);
    expect((await w.clientView()).answers.employerName).toBe('RIVERBEND FAMILY CLINIC');

    w.client.type('employerName', 'Riverbend Family Clinic');
    await w.settle(); // the same callback arrives again at 120 s

    expect((await w.clientView()).answers.employerName).toBe('Riverbend Family Clinic');
  });

  it("a late AI callback does not overwrite the attorney's edit", async () => {
    await fillQuestionnaire(w, answersWithout(w, 'employerName'));
    w.ai.extract('doc_payslip_2026_09_05', [180_000]); // slow extraction: 3 minutes
    w.client.submit();
    await w.advance(100_000);

    await w.attorney.edit('employerName', 'Riverbend Family Clinic');
    await w.settle();

    const view = await w.attorney.view();
    expect(view.answers.employerName).toBe('Riverbend Family Clinic');
    expect(view.answers.monthlyGrossIncome).toBe(9360);
    await expectCurrentDraftMatchesAnswers(w);
  });
});

describe('drafting', () => {
  it('a repeated draft callback is handled once: one draft, one notice', async () => {
    await fillQuestionnaire(w);
    w.drafting.plan([60_000, 61_000]);
    w.client.submit();
    await w.settle();

    const draftId = await expectCurrentDraftMatchesAnswers(w);
    expect(w.drafting.requests).toHaveLength(1);
    expect(w.notices.map((n) => n.draftRequestId)).toEqual([draftId]);
  });

  it('draft callbacks arrive out of order -> the attorney keeps the newest draft', async () => {
    await fillQuestionnaire(w, answersWithout(w, 'otherPartyMonthlyIncome'));
    // The first draft is slow (2 min); the second is fast (30 s) and overtakes it.
    w.drafting.plan([120_000], [30_000]);
    w.client.submit();
    await waitForDraftRequests(w, 1);

    await w.attorney.edit('otherPartyMonthlyIncome', 19496.53);
    await w.settle();

    expect((await w.attorney.view()).answers).toEqual(w.caseData.answersAsFiled);
    const draftId = await expectCurrentDraftMatchesAnswers(w);
    expect(w.notices.at(-1)?.draftRequestId).toBe(draftId);
  });

  it('answers change while a draft is being built -> that draft is never shown as current, and a fresh one follows', async () => {
    await fillQuestionnaire(w, answersWithout(w, 'otherPartyMonthlyIncome'));
    w.client.submit();
    await waitForDraftRequests(w, 1);
    await w.advance(30_000); // the first draft is still being built (90 s)

    await w.attorney.edit('otherPartyMonthlyIncome', 19496.53);
    await w.settle();

    expect(w.drafting.requests.length).toBeGreaterThanOrEqual(2);
    expect(w.drafting.requests.at(-1)?.request.answers).toEqual(w.caseData.answersAsFiled);
    await expectCurrentDraftMatchesAnswers(w);
  });

  it('a retried submit does not request a second draft', async () => {
    await fillQuestionnaire(w);
    w.network.plan([40, 4_000]); // the submit is delivered twice
    w.client.submit();
    await w.settle();

    expect(w.drafting.requests).toHaveLength(1);
    expect(w.notices).toHaveLength(1);
    await expectCurrentDraftMatchesAnswers(w);
  });
});

describe('send back', () => {
  it("the attorney edited an answer, then sent it back: the client's fix wins", async () => {
    await fillQuestionnaire(w, answersWith(w, { monthlyGrossIncome: 9630 }));
    w.client.submit();
    await w.settle();

    // The attorney first takes the payslip figure, then decides to ask the client.
    await w.attorney.edit('monthlyGrossIncome', 8967);
    await w.attorney.sendBack(['monthlyGrossIncome'], 'Your payslip shows $8,967. Is your salary higher?');
    w.client.type('monthlyGrossIncome', 9360); // yes: the yearly cost-of-living raise
    await w.advance(1_000);
    w.client.submit();
    await w.settle();

    const view = await w.attorney.view();
    expect(view.answers.monthlyGrossIncome).toBe(9360);
    await expectCurrentDraftMatchesAnswers(w);
  });
});

describe('stretch', () => {
  it('an answer the client cleared stays cleared when the AI callback repeats', async () => {
    w.ai.extract('doc_tax_return_2025', [5_000, 90_000]);
    await w.advance(6_000);
    expect((await w.clientView()).answers.monthlyGrossIncome).toBe(8225.75);

    // Last year's wages are not this year's salary. The client clears the field.
    w.client.type('monthlyGrossIncome', null);
    await w.settle();

    expect((await w.clientView()).answers.monthlyGrossIncome ?? null).toBeNull();
  });

  it('a retried first submit that lands after the attorney sent answers back does not resubmit', async () => {
    await fillQuestionnaire(w);
    w.network.plan([40, 150_000]); // the first submit is retried 2.5 minutes later
    w.client.submit();
    await w.advance(100_000); // the first draft is back

    await w.attorney.sendBack(['monthlyGrossIncome'], 'Please confirm your monthly salary.');
    await w.settle(); // the stale retry lands now

    const view = await w.clientView();
    expect(view.status).toBe('changes_requested');
    expect(view.editable).toEqual(['monthlyGrossIncome']);
  });
});
