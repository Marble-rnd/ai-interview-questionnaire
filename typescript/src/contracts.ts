/**
 * Contracts between the Answers service and the world around it.
 *
 * FIXED  = owned by another team or a vendor. You can't change it.
 * YOURS  = you may change it (add fields, change shapes) if your design needs it.
 *
 * The tests drive the service only through `AnswersService` and read it only
 * through `getClientView` / `getAttorneyView`. Keep those signatures working.
 */

export type CaseId = string;
export type QuestionId = string;
export type AnswerValue = string | number | null;

// ---------------------------------------------------------------------------
// Client app -> Answers service (over a mobile network: delayed, reordered, retried)
// ---------------------------------------------------------------------------

/**
 * YOURS. Sent by the client app once per field change, after a short debounce.
 * Today the app sends only `caseId`, `questionId` and `value` (see src/client-app.ts).
 * The client app is ours, so you may add fields to this request.
 */
export interface AutoSaveRequest {
  caseId: CaseId;
  questionId: QuestionId;
  value: AnswerValue;
  [extra: string]: unknown;
}

/** YOURS. Sent when the client taps "Submit" (first time, or after fixing sent-back answers). */
export interface SubmitRequest {
  caseId: CaseId;
  [extra: string]: unknown;
}

export type WriteResult = { ok: true } | { ok: false; error: string };

// ---------------------------------------------------------------------------
// AI extractor -> Answers service (callback; slow, can repeat, can arrive late)
// ---------------------------------------------------------------------------

/** FIXED. The AI team's extractor reads a document the client uploaded and calls back. */
export interface ExtractionCallback {
  /** One per extraction job. A retried callback carries the same id. */
  extractionId: string;
  caseId: CaseId;
  documentId: string;
  documentName: string;
  /** ISO time the extractor finished. */
  completedAt: string;
  suggestions: Array<{
    questionId: QuestionId;
    value: AnswerValue;
    /** 0..1 */
    confidence: number;
    /** Where in the document the value came from, for the attorney. */
    evidence: string;
  }>;
}

// ---------------------------------------------------------------------------
// Attorney portal -> Answers service (direct API calls)
// ---------------------------------------------------------------------------

/** YOURS. The attorney fixes an answer directly. */
export interface AttorneyEditRequest {
  caseId: CaseId;
  attorneyId: string;
  questionId: QuestionId;
  value: AnswerValue;
  [extra: string]: unknown;
}

/** YOURS. The attorney asks the client to fix specific answers. */
export interface SendBackRequest {
  caseId: CaseId;
  attorneyId: string;
  questionIds: QuestionId[];
  note: string;
  [extra: string]: unknown;
}

// ---------------------------------------------------------------------------
// Answers service <-> Drafting service (async: 1-2 minutes, callbacks can repeat or reorder)
// ---------------------------------------------------------------------------

/** FIXED. What you send to the drafting service. */
export interface DraftRequest {
  caseId: CaseId;
  /** The answers to build the documents from. Missing questions render as blank. */
  answers: Record<QuestionId, AnswerValue>;
  /** Free-form string metadata. The drafting service echoes it back in the callback. */
  metadata?: Record<string, string>;
}

/** FIXED. Returned at once when the drafting service accepts a request. */
export interface DraftAccepted {
  draftRequestId: string;
}

export interface DraftDocument {
  /** e.g. "FL-100", "FL-150" */
  name: string;
  text: string;
}

/** FIXED. Called back 1-2 minutes later. Can be delivered more than once and out of order. */
export interface DraftCallback {
  draftRequestId: string;
  caseId: CaseId;
  completedAt: string;
  documents: DraftDocument[];
  metadata?: Record<string, string>;
}

/** FIXED. Client for the drafting service. */
export interface DraftingClient {
  requestDraft(request: DraftRequest): Promise<DraftAccepted>;
}

/** FIXED. Tells the attorney a draft is ready to review ("draft ready" email/push). */
export interface AttorneyNotifier {
  draftReady(notice: { caseId: CaseId; draftRequestId: string }): Promise<void>;
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

/**
 * FIXED. Use this for the current time and for any timer (debounce, batching).
 * Do not use Date.now(), setTimeout or setInterval in the service: tests run on a
 * virtual clock, and real timers will never fire in them.
 */
export interface Clock {
  now(): number;
  nowIso(): string;
  setTimeout(fn: () => void | Promise<void>, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

export type TimerHandle = { readonly id: number };

// ---------------------------------------------------------------------------
// The questionnaire
// ---------------------------------------------------------------------------

export interface Question {
  id: QuestionId;
  label: string;
  type: 'text' | 'date' | 'money' | 'choice';
  options?: string[];
  /** Which court form the answer feeds. */
  form: 'FL-100' | 'FL-150';
}

export interface Questionnaire {
  id: string;
  version: number;
  title: string;
  questions: Question[];
}

// ---------------------------------------------------------------------------
// Read models. The tests read these. You may add fields; keep these ones.
// ---------------------------------------------------------------------------

export type QuestionnaireStatus =
  /** The client is still filling the questionnaire. */
  | 'in_progress'
  /** The client submitted. Answers are read-only for the client. */
  | 'submitted'
  /** The attorney sent some answers back. Only those are editable by the client. */
  | 'changes_requested';

export interface ClientView {
  status: QuestionnaireStatus;
  /** Current value per answered question. Unanswered questions are absent. */
  answers: Record<QuestionId, AnswerValue>;
  /** Questions the client can change right now. */
  editable: QuestionId[];
  /** Present when status is 'changes_requested'. */
  changesRequested?: { questionIds: QuestionId[]; note: string };
}

export interface AttorneyView {
  status: QuestionnaireStatus;
  answers: Record<QuestionId, AnswerValue>;
  /** The draft the attorney sees next to the answers. null until the first draft arrives. */
  draft: null | {
    draftRequestId: string;
    documents: DraftDocument[];
    /** true only if this draft was built from exactly the answers shown above. */
    isCurrent: boolean;
  };
}

// ---------------------------------------------------------------------------
// The service you build
// ---------------------------------------------------------------------------

export interface AnswersService {
  // Client app (via the network)
  handleAutoSave(request: AutoSaveRequest): Promise<WriteResult>;
  handleSubmit(request: SubmitRequest): Promise<WriteResult>;

  // AI extractor callback
  handleExtractionCallback(callback: ExtractionCallback): Promise<void>;

  // Attorney portal
  attorneyEdit(request: AttorneyEditRequest): Promise<WriteResult>;
  sendBack(request: SendBackRequest): Promise<WriteResult>;

  // Drafting service callback
  handleDraftCallback(callback: DraftCallback): Promise<void>;

  // Reads
  getClientView(caseId: CaseId): Promise<ClientView>;
  getAttorneyView(caseId: CaseId): Promise<AttorneyView>;
}

export interface ServiceDeps {
  clock: Clock;
  drafting: DraftingClient;
  notifier: AttorneyNotifier;
  questionnaire: Questionnaire;
}
