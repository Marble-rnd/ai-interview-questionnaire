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
 * Saves are debounced per field: one save goes out DEBOUNCE_MS after the last
 * keystroke. The tests type with gaps longer than DEBOUNCE_MS to get one save per change.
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
  /** Orders this app's saves for the server. A retry reuses the request, so it keeps its number. */
  private seq = 0;
  private submits = 0;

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
    this.submits += 1;
    const submissionId = `${this.caseId}-${this.submits}-${Math.random().toString(36).slice(2, 8)}`;
    const request: SubmitRequest = { caseId: this.caseId, submissionId };
    void this.transport.submit(request).then((results) => {
      for (const result of results) this.responses.push({ kind: 'submit', result });
    });
  }

  private saveNow(questionId: QuestionId, value: AnswerValue): void {
    this.seq += 1;
    const request: AutoSaveRequest = { caseId: this.caseId, questionId, value, clientSeq: this.seq };
    void this.transport.autoSave(request).then((results) => {
      for (const result of results) this.responses.push({ kind: 'autosave', questionId, result });
    });
  }
}
