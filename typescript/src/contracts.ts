/**
 * Contracts between the Answers service and the world around it.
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

/** Sent by the client app once per field change, after a short debounce. */
export interface AutoSaveRequest {
  caseId: CaseId;
  questionId: QuestionId;
  value: AnswerValue;
  /**
   * Increases per client app instance; assigned when the save is sent (after the debounce).
   * A retry carries the same value. The server ignores a save whose clientSeq is not higher
   * than the last one it applied to that question.
   */
  clientSeq: number;
}

/** Sent when the client taps "Submit" (first time, or after fixing sent-back answers). */
export interface SubmitRequest {
  caseId: CaseId;
  /** One per tap on Submit; a retry carries the same id. Makes submit idempotent. */
  submissionId: string;
}

export type WriteResult = { ok: true } | { ok: false; error: string };

// ---------------------------------------------------------------------------
// AI extractor -> Answers service (callback; slow, can repeat, can arrive late)
// ---------------------------------------------------------------------------

/** The AI team's extractor reads a document the client uploaded and calls back. */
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

/** The attorney fixes an answer directly. */
export interface AttorneyEditRequest {
  caseId: CaseId;
  attorneyId: string;
  questionId: QuestionId;
  value: AnswerValue;
}

/** The attorney asks the client to fix specific answers. */
export interface SendBackRequest {
  caseId: CaseId;
  attorneyId: string;
  questionIds: QuestionId[];
  note: string;
}

// ---------------------------------------------------------------------------
// Answers service <-> Drafting service (async: 1-2 minutes, callbacks can repeat or reorder)
// ---------------------------------------------------------------------------

/** What you send to the drafting service. */
export interface DraftRequest {
  caseId: CaseId;
  /** The answers to build the documents from. Missing questions render as blank. */
  answers: Record<QuestionId, AnswerValue>;
  /** Free-form string metadata. The drafting service echoes it back in the callback. */
  metadata?: Record<string, string>;
}

/** Returned at once when the drafting service accepts a request. */
export interface DraftAccepted {
  draftRequestId: string;
}

export interface DraftDocument {
  /** e.g. "FL-100", "FL-150" */
  name: string;
  text: string;
}

/** Called back 1-2 minutes later. Can be delivered more than once and out of order. */
export interface DraftCallback {
  draftRequestId: string;
  caseId: CaseId;
  completedAt: string;
  documents: DraftDocument[];
  metadata?: Record<string, string>;
}

/** Client for the drafting service. */
export interface DraftingClient {
  requestDraft(request: DraftRequest): Promise<DraftAccepted>;
}

/** Tells the attorney a draft is ready to review ("draft ready" email/push). */
export interface AttorneyNotifier {
  draftReady(notice: { caseId: CaseId; draftRequestId: string }): Promise<void>;
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

/**
 * Use this for the current time and for any timer (debounce, batching).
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
// Read models. The tests read these.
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

/** One changed field, as seen by one attorney. */
export interface FieldChange {
  questionId: QuestionId;
  /** What this attorney last knew. Absent: the field was unanswered then. */
  previousValue?: AnswerValue;
  /** Absent: the field is now empty or cleared. */
  currentValue?: AnswerValue;
  /** Who made the latest change (never this attorney). */
  changedBy: { source: 'client' | 'ai' | 'attorney'; actorId: string };
  changedAt: string;
}

/** What the attorney portal gets when the attorney opens the case. */
export interface AttorneyReadView extends AttorneyView {
  changedSinceLastRead: FieldChange[];
  /** When this attorney opened the case before; null on the first open. */
  lastReadAt: string | null;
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

  /**
   * The attorney opens the case. Returns the changes since this attorney's last open,
   * then moves their read marker (same transaction). getAttorneyView never moves it.
   */
  openAttorneyView(caseId: CaseId, attorneyId: string): Promise<AttorneyReadView>;

  /** Optional. Called when a test ends, for example to release connections. */
  close?(): Promise<void>;
}

export interface ServiceDeps {
  clock: Clock;
  drafting: DraftingClient;
  notifier: AttorneyNotifier;
  questionnaire: Questionnaire;
  /**
   * A name unique to this test run, safe to use in identifiers ([a-z0-9_]).
   * Each test creates a new service; if you store data outside the process,
   * use this to keep one test's data apart from another's.
   */
  namespace: string;
}
