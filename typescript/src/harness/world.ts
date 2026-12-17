import type {
  AnswersService,
  AnswerValue,
  AttorneyNotifier,
  QuestionId,
  ServiceDeps,
  WriteResult,
} from '../contracts.js';
import { ClientApp } from '../client-app.js';
import { createAnswersService } from '../service.js';
import { FakeAiExtractor } from './ai-extractor.js';
import { VirtualClock } from './clock.js';
import { loadCase, loadQuestionnaire } from './data.js';
import { FakeDraftingService, renderDraft } from './drafting.js';
import { FakeNetwork } from './network.js';

/**
 * Everything wired together for tests and the demo:
 *
 *   client app --(fake network)--> Answers service <--(callbacks)-- fake AI extractor
 *   attorney ----(direct calls)--> Answers service --(requests)---> fake drafting service
 *                                                  --(notices)---> fake attorney notifier
 *
 * The world also checks two invariants after every event:
 *   1. If the attorney view says the draft is current, the draft matches the answers shown.
 *   2. A "draft ready" notice is only sent for the draft the attorney sees, while it is current.
 */
let worldCounter = 0;

export async function createWorld(
  options: { createService?: (deps: ServiceDeps) => AnswersService | Promise<AnswersService> } = {},
) {
  const clock = new VirtualClock();
  const questionnaire = loadQuestionnaire();
  const caseData = loadCase();
  const caseId = caseData.caseId;
  const attorneyId = caseData.people.attorney.id;
  const violations: string[] = [];

  const notices: Array<{ caseId: string; draftRequestId: string; at: string }> = [];
  let service: AnswersService;

  const notifier: AttorneyNotifier = {
    async draftReady(notice) {
      notices.push({ ...notice, at: clock.stamp() });
      const view = await service.getAttorneyView(notice.caseId);
      if (!view.draft || view.draft.draftRequestId !== notice.draftRequestId || !view.draft.isCurrent) {
        violations.push(
          `${clock.stamp()} "draft ready" sent for ${notice.draftRequestId}, but the attorney sees ` +
            (view.draft
              ? `${view.draft.draftRequestId} (isCurrent=${String(view.draft.isCurrent)})`
              : 'no draft'),
        );
      }
    },
  };

  const drafting = new FakeDraftingService(clock, questionnaire);
  worldCounter += 1;
  const namespace = `t${process.pid}_${worldCounter}_${Math.random().toString(36).slice(2, 8)}`;
  const deps: ServiceDeps = { clock, drafting, notifier, questionnaire, namespace };
  service = await (options.createService ?? createAnswersService)(deps);
  drafting.connect((callback) => service.handleDraftCallback(callback));

  const network = new FakeNetwork(clock);
  const client = new ClientApp(caseId, clock, {
    autoSave: (request) => network.send('autosave', request, (r) => service.handleAutoSave(r)),
    submit: (request) => network.send('submit', request, (r) => service.handleSubmit(r)),
  });

  const ai = new FakeAiExtractor(clock, caseData, (callback) => service.handleExtractionCallback(callback));

  async function checkInvariants(after: string): Promise<void> {
    const view = await service.getAttorneyView(caseId);
    if (view.draft?.isCurrent) {
      const expected = renderDraft(view.answers, questionnaire);
      if (JSON.stringify(expected) !== JSON.stringify(view.draft.documents)) {
        violations.push(
          `${clock.stamp()} after "${after}": draft ${view.draft.draftRequestId} is marked current ` +
            `but was not built from the answers on screen`,
        );
      }
    }
  }
  clock.afterEachEvent(checkInvariants);

  const attorney = {
    id: attorneyId,
    async edit(questionId: QuestionId, value: AnswerValue): Promise<WriteResult> {
      const result = await service.attorneyEdit({ caseId, attorneyId, questionId, value });
      await clock.flush();
      await checkInvariants(`attorney edit ${questionId}`);
      return result;
    },
    async sendBack(questionIds: QuestionId[], note: string): Promise<WriteResult> {
      const result = await service.sendBack({ caseId, attorneyId, questionIds, note });
      await clock.flush();
      await checkInvariants('attorney send back');
      return result;
    },
    view: () => service.getAttorneyView(caseId),
  };

  return {
    namespace,
    /** Ends the test: lets the service release what it holds (see AnswersService.close). */
    close: async () => {
      await service.close?.();
    },
    caseId,
    caseData,
    questionnaire,
    clock,
    service,
    network,
    client,
    ai,
    drafting,
    attorney,
    /** "Draft ready" notices the attorney received. */
    notices,
    /** Invariant violations seen so far. Tests expect this to stay empty. */
    violations,
    clientView: () => service.getClientView(caseId),
    advance: (ms: number) => clock.advance(ms),
    settle: () => clock.settle(),
    /** What the drafting service would render for these answers. */
    render: (answers: Record<QuestionId, AnswerValue>) => renderDraft(answers, questionnaire),
  };
}

export type World = Awaited<ReturnType<typeof createWorld>>;
