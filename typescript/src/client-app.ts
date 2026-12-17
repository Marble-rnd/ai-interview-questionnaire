import type {
  AnswerValue,
  AutoSaveRequest,
  CaseId,
  Clock,
  QuestionId,
  SubmitRequest,
  TimerHandle,
  WriteResult,
} from './contracts.js';

/**
 * The save logic of our client app (mobile and web), reduced to what matters here.
 *
 * YOURS: this is our own app, so you may change what it sends (add fields to the
 * requests, keep local state). Keep the per-field debounce: it is how the real app
 * behaves, and the tests type with gaps longer than DEBOUNCE_MS to get one save
 * per change.
 */
export interface ClientTransport {
  autoSave(request: AutoSaveRequest): Promise<WriteResult[]>;
  submit(request: SubmitRequest): Promise<WriteResult[]>;
}

export class ClientApp {
  static readonly DEBOUNCE_MS = 400;

  /** Every response the app received, in arrival order (a retried request gets two). */
  readonly responses: Array<{ kind: 'autosave' | 'submit'; questionId?: QuestionId; result: WriteResult }> = [];

  private pending = new Map<QuestionId, TimerHandle>();

  constructor(
    private readonly caseId: CaseId,
    private readonly clock: Clock,
    private readonly transport: ClientTransport,
  ) {}

  /** The client changes a field. One save goes out DEBOUNCE_MS after the last keystroke. */
  type(questionId: QuestionId, value: AnswerValue): void {
    const previous = this.pending.get(questionId);
    if (previous) this.clock.clearTimeout(previous);
    const handle = this.clock.setTimeout(() => {
      this.pending.delete(questionId);
      this.saveNow(questionId, value);
    }, ClientApp.DEBOUNCE_MS);
    this.pending.set(questionId, handle);
  }

  /** The client taps "Submit". */
  submit(): void {
    const request: SubmitRequest = { caseId: this.caseId };
    void this.transport.submit(request).then((results) => {
      for (const result of results) this.responses.push({ kind: 'submit', result });
    });
  }

  private saveNow(questionId: QuestionId, value: AnswerValue): void {
    const request: AutoSaveRequest = { caseId: this.caseId, questionId, value };
    void this.transport.autoSave(request).then((results) => {
      for (const result of results) this.responses.push({ kind: 'autosave', questionId, result });
    });
  }
}
