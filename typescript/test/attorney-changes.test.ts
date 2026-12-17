import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorld, type World } from '../src/harness/world.js';
import { answersWith, fillQuestionnaire } from './helpers.js';

/**
 * New requirement (added with the exercise's change phase): the attorney sees which answers
 * changed since they last opened the case, with the value they last knew and who changed it.
 * Opening is `openAttorneyView`; the harness's own getAttorneyView calls never count as a read.
 */

let w: World;
const open = () => w.service.openAttorneyView(w.caseId, w.attorney.id);
const changedIds = async () => (await open()).changedSinceLastRead.map((c) => c.questionId).sort();

beforeEach(async () => {
  w = await createWorld();
});
afterEach(async () => {
  await w.close();
  expect(w.violations, 'invariant violations').toEqual([]);
});

describe('attorney: changed since last read', () => {
  it('the first open lists every answered field, with no previous value', async () => {
    await fillQuestionnaire(w);
    w.client.submit();
    await w.settle();

    const view = await open();
    expect(view.lastReadAt).toBeNull();
    expect(view.changedSinceLastRead.map((c) => c.questionId).sort()).toEqual(
      Object.keys(w.caseData.answersAsFiled).sort(),
    );
    expect(view.changedSinceLastRead.every((c) => !('previousValue' in c))).toBe(true);
    expect(view.changedSinceLastRead.every((c) => c.changedBy.source === 'client')).toBe(true);
  });

  it('a second open with no writes in between lists nothing', async () => {
    await fillQuestionnaire(w);
    await open();
    const again = await open();
    expect(again.changedSinceLastRead).toEqual([]);
    expect(again.lastReadAt).not.toBeNull();
  });

  it('after a send-back, the client fix shows the old and the new value', async () => {
    await fillQuestionnaire(w, answersWith(w, { monthlyGrossIncome: 9630 }));
    w.client.submit();
    await w.settle();
    await open();

    await w.attorney.sendBack(['monthlyGrossIncome'], 'Please check.');
    w.client.type('monthlyGrossIncome', 9360);
    await w.advance(1_000);
    w.client.submit();
    await w.settle();

    const view = await open();
    expect(view.changedSinceLastRead).toEqual([
      {
        questionId: 'monthlyGrossIncome',
        previousValue: 9630,
        currentValue: 9360,
        changedBy: { source: 'client', actorId: 'client' },
        changedAt: expect.any(String),
      },
    ]);
  });

  it("the attorney's own edit is not listed; a later client change shows the attorney's value as previous", async () => {
    await fillQuestionnaire(w, answersWith(w, { monthlyGrossIncome: 9630 }));
    w.client.submit();
    await w.settle();
    await open();

    await w.attorney.edit('monthlyGrossIncome', 8967);
    expect(await changedIds()).toEqual([]);

    await w.attorney.sendBack(['monthlyGrossIncome'], 'Is your salary higher?');
    w.client.type('monthlyGrossIncome', 9360);
    await w.settle();

    const [change] = (await open()).changedSinceLastRead;
    expect(change).toMatchObject({ questionId: 'monthlyGrossIncome', previousValue: 8967, currentValue: 9360 });
  });

  it('an AI fill counts as a change made by the AI', async () => {
    const extractionId = w.ai.extract('doc_payslip_2026_09_05', [30_000]);
    await w.settle();

    const view = await open();
    expect(view.changedSinceLastRead.map((c) => [c.questionId, c.changedBy])).toEqual([
      ['employerName', { source: 'ai', actorId: `ai:${extractionId}` }],
      ['monthlyGrossIncome', { source: 'ai', actorId: `ai:${extractionId}` }],
    ]);
  });

  it("the harness's getAttorneyView calls don't count as a read", async () => {
    await fillQuestionnaire(w);
    await open();

    w.client.type('employerName', 'Riverbend Family Clinic, Inc.');
    await w.settle(); // the world reads getAttorneyView after every event
    await w.attorney.view();

    expect(await changedIds()).toEqual(['employerName']);
  });

  it('a field changed and changed back since the last open is not listed', async () => {
    await fillQuestionnaire(w);
    await open();

    w.client.type('employerName', 'Someone Else');
    await w.advance(1_000);
    w.client.type('employerName', 'Riverbend Family Clinic');
    await w.settle();

    expect(await changedIds()).toEqual([]);
  });
});
