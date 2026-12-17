import type {
  AnswersService,
  AnswerValue,
  AttorneyReadView,
  AttorneyView,
  CaseId,
  ClientView,
  FieldChange,
  QuestionId,
  ServiceDeps,
  WriteResult,
} from './contracts.js';
import { openStore, type AnswerRow, type CaseRow, type Store } from './store.js';

/**
 * The Answers service. Decisions and invariants: see AGENTS.md at the repo root.
 *
 * Shape of every handler: one store transaction that decides and records, then, after commit,
 * any call to the outside world (drafting service, attorney notifier). Nothing lives in process
 * memory, so any replica can handle any request or callback.
 */

const isEmpty = (v: AnswerValue | undefined): boolean => v === null || v === undefined || v === '';

/** Identifies a set of answers. Empty values drop out: the drafting service renders them all as blank. */
export function fingerprint(answers: Record<QuestionId, AnswerValue>): string {
  const entries = Object.entries(answers)
    .filter(([, v]) => !isEmpty(v))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(entries);
}

/** The answers shown to people: answered questions only (cleared ones are absent). */
function currentAnswers(rows: AnswerRow[]): Record<QuestionId, AnswerValue> {
  const answers: Record<QuestionId, AnswerValue> = {};
  for (const row of rows) if (row.value !== null) answers[row.questionId] = row.value;
  return answers;
}

function editable(c: CaseRow, all: QuestionId[]): QuestionId[] {
  switch (c.status) {
    case 'in_progress':
      return [...all];
    case 'submitted':
      return [];
    case 'changes_requested':
      return [...(c.changesRequested?.questionIds ?? [])];
  }
}

const fail = (error: string): WriteResult => ({ ok: false, error });
const OK: WriteResult = { ok: true };

export function createAnswersService(deps: ServiceDeps): AnswersService {
  const { clock, drafting, notifier, questionnaire } = deps;
  const store: Store = openStore(deps.namespace);
  const allQuestions = questionnaire.questions.map((q) => q.id);
  const isQuestion = (id: QuestionId) => allQuestions.includes(id);

  /**
   * Outbox: record the draft row (with our own id) in a transaction, then call the drafting
   * service after commit. Skipped when the newest draft was already built from these answers.
   */
  async function requestDraftIfNeeded(caseId: CaseId): Promise<void> {
    const pending = store.tx(() => {
      const answers = currentAnswers(store.getAnswers(caseId));
      const fp = fingerprint(answers);
      if (store.latestDraft(caseId)?.fingerprint === fp) return null;
      return { id: store.insertDraft(caseId, fp, answers), answers };
    });
    if (!pending) return;
    const accepted = await drafting.requestDraft({
      caseId,
      answers: pending.answers,
      metadata: { draftId: String(pending.id) },
    });
    store.tx(() => store.setDraftRequestId(pending.id, accepted.draftRequestId));
  }

  function attorneyView(caseId: CaseId): AttorneyView {
    const c = store.getCase(caseId);
    const answers = currentAnswers(store.getAnswers(caseId));
    const shown = store.shownDraft(caseId);
    return {
      status: c.status,
      answers,
      draft:
        shown && shown.documents && shown.draftRequestId
          ? {
              draftRequestId: shown.draftRequestId,
              documents: shown.documents,
              // Computed on every read, never stored: any answer change makes it false at once.
              isCurrent: shown.fingerprint === fingerprint(answers),
            }
          : null,
    };
  }

  return {
    async handleAutoSave({ caseId, questionId, value, clientSeq }) {
      return store.tx(() => {
        const c = store.getCase(caseId);
        if (!isQuestion(questionId)) return fail(`Unknown question ${questionId}`);
        if (!editable(c, allQuestions).includes(questionId)) {
          return fail(`${questionId} can't be changed while the questionnaire is ${c.status}`);
        }
        const existing = store.getAnswer(caseId, questionId);
        // A stale save or a retry: the client already sent something newer. Acknowledge, change nothing.
        if (existing && clientSeq <= existing.lastClientSeq) return OK;
        store.writeAnswer(
          caseId,
          { questionId, value, source: 'client', humanSet: true, lastClientSeq: clientSeq },
          'client',
          clock.nowIso(),
        );
        return OK;
      });
    },

    async handleSubmit({ caseId, submissionId }) {
      const submitted = store.tx(() => {
        if (!store.markProcessed('submission', submissionId)) return false; // a retried tap
        const c = store.getCase(caseId);
        if (c.status === 'submitted') return false;
        store.setStatus(caseId, 'submitted', null);
        return true;
      });
      if (submitted) await requestDraftIfNeeded(caseId);
      return OK;
    },

    async handleExtractionCallback({ extractionId, caseId, documentId, suggestions }) {
      store.tx(() => {
        if (!store.markProcessed('extraction', extractionId)) return; // a repeated callback
        for (const s of suggestions) store.insertSuggestion(caseId, extractionId, documentId, s);
        // After submit the answers are under review: suggestions are kept for the attorney only.
        if (store.getCase(caseId).status !== 'in_progress') return;
        for (const s of suggestions) {
          if (!isQuestion(s.questionId) || isEmpty(s.value)) continue;
          if (store.getAnswer(caseId, s.questionId)) continue; // someone (or an earlier AI) already answered
          store.writeAnswer(
            caseId,
            { questionId: s.questionId, value: s.value, source: 'ai', humanSet: false, lastClientSeq: 0 },
            `ai:${extractionId}`,
            clock.nowIso(),
          );
        }
      });
    },

    async attorneyEdit({ caseId, attorneyId, questionId, value }) {
      const result = store.tx(() => {
        if (!isQuestion(questionId)) return { result: fail(`Unknown question ${questionId}`), draft: false };
        const existing = store.getAnswer(caseId, questionId);
        store.writeAnswer(
          caseId,
          {
            questionId,
            value,
            source: 'attorney',
            humanSet: true,
            // Kept, so a retry of an old client save still can't overwrite this edit.
            lastClientSeq: existing?.lastClientSeq ?? 0,
          },
          attorneyId,
          clock.nowIso(),
        );
        return { result: OK, draft: store.getCase(caseId).status === 'submitted' };
      });
      if (result.draft) await requestDraftIfNeeded(caseId);
      return result.result;
    },

    async sendBack({ caseId, questionIds, note }) {
      return store.tx(() => {
        const c = store.getCase(caseId);
        if (c.status !== 'submitted') return fail(`Can only send back a submitted questionnaire (it is ${c.status})`);
        if (questionIds.length === 0) return fail('No questions to send back');
        const unknown = questionIds.find((id) => !isQuestion(id));
        if (unknown) return fail(`Unknown question ${unknown}`);
        store.setStatus(caseId, 'changes_requested', { questionIds: [...questionIds], note });
        return OK;
      });
    },

    async handleDraftCallback({ draftRequestId, caseId, documents, metadata }) {
      const notify = store.tx(() => {
        const ownId = metadata?.draftId !== undefined ? Number(metadata.draftId) : undefined;
        const row = store.findDraft(ownId, draftRequestId);
        if (!row) return false;
        if (row.draftRequestId === null) store.setDraftRequestId(row.id, draftRequestId);
        if (!store.markDraftReceived(row.id, documents, clock.nowIso())) return false; // a repeated callback
        const shown = store.shownDraft(caseId);
        const current = fingerprint(currentAnswers(store.getAnswers(caseId)));
        // Notify only for the draft on screen, only while it is current, only once.
        return shown?.id === row.id && row.fingerprint === current && store.markNotified(row.id, clock.nowIso());
      });
      // Saved first, notified second: the notifier reads the attorney view straight away.
      if (notify) await notifier.draftReady({ caseId, draftRequestId });
    },

    async getClientView(caseId) {
      return store.tx((): ClientView => {
        const c = store.getCase(caseId);
        const view: ClientView = {
          status: c.status,
          answers: currentAnswers(store.getAnswers(caseId)),
          editable: editable(c, allQuestions),
        };
        if (c.status === 'changes_requested' && c.changesRequested) view.changesRequested = c.changesRequested;
        return view;
      });
    },

    async getAttorneyView(caseId) {
      return store.tx(() => attorneyView(caseId));
    },

    async openAttorneyView(caseId, attorneyId) {
      return store.tx((): AttorneyReadView => {
        const view = attorneyView(caseId);
        const read = store.getRead(caseId, attorneyId);
        const seen = read?.seenVersion ?? 0;
        const upTo = store.answersVersion(caseId);
        const events = store.answerEventsSince(caseId, seen);
        const byOthers = (e: { actorId: string }) => e.actorId !== attorneyId;

        const changed: FieldChange[] = [];
        const questions = [...new Set(events.filter(byOthers).map((e) => e.questionId))];
        for (const questionId of questions) {
          // What this attorney last knew: their last open, or their own later edit of this field.
          const baseline = Math.max(seen, store.lastOwnEditVersion(caseId, questionId, attorneyId));
          const later = events.filter((e) => e.questionId === questionId && e.version > baseline && byOthers(e));
          const latest = later.at(-1);
          if (!latest) continue;
          const previous = store.valueAt(caseId, questionId, baseline)?.value ?? null;
          const current = store.getAnswer(caseId, questionId)?.value ?? null;
          if ((isEmpty(previous) && isEmpty(current)) || previous === current) continue; // changed back
          const change: FieldChange = {
            questionId,
            changedBy: { source: latest.source, actorId: latest.actorId },
            changedAt: latest.at,
          };
          if (!isEmpty(previous)) change.previousValue = previous;
          if (!isEmpty(current)) change.currentValue = current;
          changed.push(change);
        }

        store.setRead(caseId, attorneyId, upTo, clock.nowIso());
        return { ...view, changedSinceLastRead: changed, lastReadAt: read?.readAt ?? null };
      });
    },

    async close() {
      store.close();
    },
  };
}
