import type {
  AnswerValue,
  DraftAccepted,
  DraftCallback,
  DraftDocument,
  DraftingClient,
  DraftRequest,
  QuestionId,
  Questionnaire,
} from '../contracts.js';
import type { VirtualClock } from './clock.js';

/**
 * Fake drafting service (the real one fills the court forms, e.g. FL-100 and FL-150).
 *
 * `requestDraft` returns at once with a draftRequestId. The documents arrive later
 * through the callback. Each request gets a callback plan: delays (ms after the request).
 *   [90000]          one callback after 90 s (the default)
 *   [60000, 61000]   the same callback delivered twice
 * Tests set plans with `plan()`, in request order.
 */
export class FakeDraftingService implements DraftingClient {
  defaultCallbackDelaysMs = [90_000];
  readonly requests: Array<{ draftRequestId: string; request: DraftRequest; requestedAt: number }> = [];
  private plans: number[][] = [];
  private deliver: ((callback: DraftCallback) => Promise<void>) | null = null;
  private counter = 0;

  constructor(
    private readonly clock: VirtualClock,
    private readonly questionnaire: Questionnaire,
  ) {}

  connect(deliver: (callback: DraftCallback) => Promise<void>): void {
    this.deliver = deliver;
  }

  /** Callback plans for the next draft requests, in request order. */
  plan(...plans: number[][]): void {
    this.plans.push(...plans);
  }

  async requestDraft(request: DraftRequest): Promise<DraftAccepted> {
    this.counter += 1;
    const draftRequestId = `draft_${String(this.counter).padStart(3, '0')}`;
    const snapshot = structuredClone(request);
    this.requests.push({ draftRequestId, request: snapshot, requestedAt: this.clock.now() });

    const plan = this.plans.shift() ?? this.defaultCallbackDelaysMs;
    plan.forEach((delay, attempt) => {
      const label = `drafting: callback ${draftRequestId}${attempt > 0 ? ` (repeat ${attempt})` : ''}`;
      this.clock.schedule(delay, label, async () => {
        if (!this.deliver) throw new Error('FakeDraftingService is not connected');
        const callback: DraftCallback = {
          draftRequestId,
          caseId: snapshot.caseId,
          completedAt: this.clock.nowIso(),
          documents: renderDraft(snapshot.answers, this.questionnaire),
          ...(snapshot.metadata ? { metadata: { ...snapshot.metadata } } : {}),
        };
        await this.deliver(callback);
      });
    });
    return { draftRequestId };
  }
}

/** How the drafting service renders answers into documents. Deterministic. */
export function renderDraft(
  answers: Record<QuestionId, AnswerValue>,
  questionnaire: Questionnaire,
): DraftDocument[] {
  const forms: Array<DraftDocument['name']> = ['FL-100', 'FL-150'];
  return forms.map((form) => {
    const lines = questionnaire.questions
      .filter((q) => q.form === form)
      .map((q) => {
        const value = answers[q.id];
        return `${q.label}: ${value === undefined || value === null || value === '' ? '________' : String(value)}`;
      });
    return { name: form, text: [`${form} (INITIAL DRAFT)`, ...lines].join('\n') };
  });
}
