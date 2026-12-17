import Database from 'better-sqlite3';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  AnswerValue,
  CaseId,
  DraftDocument,
  ExtractionCallback,
  QuestionId,
  QuestionnaireStatus,
} from './contracts.js';

/**
 * The only module that runs SQL.
 *
 * SQLite here; in production the same tables live in Postgres, shared by every replica.
 * `tx` uses BEGIN IMMEDIATE, which takes the write lock up front: the SQLite stand-in for
 * `SELECT … FOR UPDATE` on the case row. Every handler runs in one transaction.
 */

export type Source = 'client' | 'ai' | 'attorney';

export interface CaseRow {
  caseId: CaseId;
  status: QuestionnaireStatus;
  changesRequested: { questionIds: QuestionId[]; note: string } | null;
}

export interface AnswerRow {
  questionId: QuestionId;
  /** null with humanSet = a person cleared the field on purpose. */
  value: AnswerValue;
  source: Source;
  /** A client or attorney set it. AI must not overwrite it. */
  humanSet: boolean;
  /** 0 if the client never saved it. */
  lastClientSeq: number;
  updatedAt: string;
}

export interface AnswerEvent {
  /** Per case, increasing. One per accepted answer change. */
  version: number;
  questionId: QuestionId;
  value: AnswerValue;
  source: Source;
  /** 'client' | `ai:${extractionId}` | attorneyId */
  actorId: string;
  at: string;
}

export interface DraftRow {
  /** Autoincrement = request order. "Newest" means the highest id. */
  id: number;
  caseId: CaseId;
  draftRequestId: string | null;
  fingerprint: string;
  answers: Record<QuestionId, AnswerValue>;
  documents: DraftDocument[] | null;
  receivedAt: string | null;
  notifiedAt: string | null;
}

export interface Store {
  tx<T>(fn: () => T): T;
  getCase(caseId: CaseId): CaseRow;
  setStatus(caseId: CaseId, status: QuestionnaireStatus, changesRequested: CaseRow['changesRequested']): void;
  getAnswers(caseId: CaseId): AnswerRow[];
  getAnswer(caseId: CaseId, questionId: QuestionId): AnswerRow | undefined;
  writeAnswer(caseId: CaseId, row: Omit<AnswerRow, 'updatedAt'>, actorId: string, now: string): void;
  answerEventsSince(caseId: CaseId, sinceVersion: number): AnswerEvent[];
  valueAt(caseId: CaseId, questionId: QuestionId, version: number): { value: AnswerValue } | undefined;
  lastOwnEditVersion(caseId: CaseId, questionId: QuestionId, actorId: string): number;
  answersVersion(caseId: CaseId): number;
  getRead(caseId: CaseId, attorneyId: string): { seenVersion: number; readAt: string } | undefined;
  setRead(caseId: CaseId, attorneyId: string, seenVersion: number, now: string): void;
  insertSuggestion(
    caseId: CaseId,
    extractionId: string,
    documentId: string,
    suggestion: ExtractionCallback['suggestions'][number],
  ): void;
  markProcessed(kind: 'extraction' | 'submission', key: string): boolean;
  insertDraft(caseId: CaseId, fingerprint: string, answers: Record<QuestionId, AnswerValue>): number;
  setDraftRequestId(id: number, draftRequestId: string): void;
  latestDraft(caseId: CaseId): DraftRow | undefined;
  findDraft(byId: number | undefined, byRequestId: string): DraftRow | undefined;
  markDraftReceived(id: number, documents: DraftDocument[], now: string): boolean;
  shownDraft(caseId: CaseId): DraftRow | undefined;
  markNotified(id: number, now: string): boolean;
  close(): void;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS cases (
  case_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  changes_requested_json TEXT,
  answers_version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS answers (
  case_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  value_json TEXT NOT NULL,
  source TEXT NOT NULL,
  human_set INTEGER NOT NULL,
  last_client_seq INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (case_id, question_id)
);
CREATE TABLE IF NOT EXISTS answer_events (
  case_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  question_id TEXT NOT NULL,
  value_json TEXT NOT NULL,
  source TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (case_id, version)
);
CREATE INDEX IF NOT EXISTS answer_events_by_question ON answer_events (case_id, question_id, version);
CREATE TABLE IF NOT EXISTS attorney_reads (
  case_id TEXT NOT NULL,
  attorney_id TEXT NOT NULL,
  seen_version INTEGER NOT NULL,
  read_at TEXT NOT NULL,
  PRIMARY KEY (case_id, attorney_id)
);
CREATE TABLE IF NOT EXISTS suggestions (
  extraction_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  value_json TEXT NOT NULL,
  confidence REAL NOT NULL,
  evidence TEXT NOT NULL,
  PRIMARY KEY (extraction_id, question_id)
);
CREATE TABLE IF NOT EXISTS processed (
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  PRIMARY KEY (kind, key)
);
CREATE TABLE IF NOT EXISTS drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT NOT NULL,
  draft_request_id TEXT UNIQUE,
  fingerprint TEXT NOT NULL,
  answers_json TEXT NOT NULL,
  documents_json TEXT,
  received_at TEXT,
  notified_at TEXT
);
`;

type DraftDbRow = {
  id: number;
  case_id: string;
  draft_request_id: string | null;
  fingerprint: string;
  answers_json: string;
  documents_json: string | null;
  received_at: string | null;
  notified_at: string | null;
};

type AnswerDbRow = {
  question_id: string;
  value_json: string;
  source: Source;
  human_set: number;
  last_client_seq: number;
  updated_at: string;
};

type EventDbRow = {
  version: number;
  question_id: string;
  value_json: string;
  source: Source;
  actor_id: string;
  at: string;
};

const toDraft = (r: DraftDbRow): DraftRow => ({
  id: r.id,
  caseId: r.case_id,
  draftRequestId: r.draft_request_id,
  fingerprint: r.fingerprint,
  answers: JSON.parse(r.answers_json) as Record<QuestionId, AnswerValue>,
  documents: r.documents_json === null ? null : (JSON.parse(r.documents_json) as DraftDocument[]),
  receivedAt: r.received_at,
  notifiedAt: r.notified_at,
});

const toAnswer = (r: AnswerDbRow): AnswerRow => ({
  questionId: r.question_id,
  value: JSON.parse(r.value_json) as AnswerValue,
  source: r.source,
  humanSet: r.human_set === 1,
  lastClientSeq: r.last_client_seq,
  updatedAt: r.updated_at,
});

const toEvent = (r: EventDbRow): AnswerEvent => ({
  version: r.version,
  questionId: r.question_id,
  value: JSON.parse(r.value_json) as AnswerValue,
  source: r.source,
  actorId: r.actor_id,
  at: r.at,
});

export function openStore(namespace: string): Store {
  const file = join(tmpdir(), `answers_${namespace}.db`);
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA);

  const ensureCase = db.prepare(
    `INSERT INTO cases (case_id, status) VALUES (?, 'in_progress') ON CONFLICT (case_id) DO NOTHING`,
  );
  const selectCase = db.prepare(`SELECT status, changes_requested_json FROM cases WHERE case_id = ?`);

  const store: Store = {
    tx<T>(fn: () => T): T {
      // better-sqlite3 transactions are synchronous, so no await can split one.
      return db.transaction(fn).immediate();
    },

    getCase(caseId) {
      ensureCase.run(caseId);
      const row = selectCase.get(caseId) as { status: QuestionnaireStatus; changes_requested_json: string | null };
      return {
        caseId,
        status: row.status,
        changesRequested: row.changes_requested_json ? JSON.parse(row.changes_requested_json) : null,
      };
    },

    setStatus(caseId, status, changesRequested) {
      ensureCase.run(caseId);
      db.prepare(`UPDATE cases SET status = ?, changes_requested_json = ? WHERE case_id = ?`).run(
        status,
        changesRequested ? JSON.stringify(changesRequested) : null,
        caseId,
      );
    },

    getAnswers(caseId) {
      const rows = db
        .prepare(`SELECT * FROM answers WHERE case_id = ? ORDER BY question_id`)
        .all(caseId) as AnswerDbRow[];
      return rows.map(toAnswer);
    },

    getAnswer(caseId, questionId) {
      const row = db
        .prepare(`SELECT * FROM answers WHERE case_id = ? AND question_id = ?`)
        .get(caseId, questionId) as AnswerDbRow | undefined;
      return row ? toAnswer(row) : undefined;
    },

    writeAnswer(caseId, row, actorId, now) {
      ensureCase.run(caseId);
      const valueJson = JSON.stringify(row.value);
      db.prepare(
        `INSERT INTO answers (case_id, question_id, value_json, source, human_set, last_client_seq, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (case_id, question_id) DO UPDATE SET
           value_json = excluded.value_json, source = excluded.source, human_set = excluded.human_set,
           last_client_seq = excluded.last_client_seq, updated_at = excluded.updated_at`,
      ).run(caseId, row.questionId, valueJson, row.source, row.humanSet ? 1 : 0, row.lastClientSeq, now);
      const { answers_version: version } = db
        .prepare(`UPDATE cases SET answers_version = answers_version + 1 WHERE case_id = ? RETURNING answers_version`)
        .get(caseId) as { answers_version: number };
      db.prepare(
        `INSERT INTO answer_events (case_id, version, question_id, value_json, source, actor_id, at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(caseId, version, row.questionId, valueJson, row.source, actorId, now);
    },

    answerEventsSince(caseId, sinceVersion) {
      const rows = db
        .prepare(`SELECT * FROM answer_events WHERE case_id = ? AND version > ? ORDER BY version`)
        .all(caseId, sinceVersion) as EventDbRow[];
      return rows.map(toEvent);
    },

    valueAt(caseId, questionId, version) {
      const row = db
        .prepare(
          `SELECT value_json FROM answer_events
           WHERE case_id = ? AND question_id = ? AND version <= ? ORDER BY version DESC LIMIT 1`,
        )
        .get(caseId, questionId, version) as { value_json: string } | undefined;
      return row ? { value: JSON.parse(row.value_json) as AnswerValue } : undefined;
    },

    lastOwnEditVersion(caseId, questionId, actorId) {
      const row = db
        .prepare(
          `SELECT MAX(version) AS v FROM answer_events WHERE case_id = ? AND question_id = ? AND actor_id = ?`,
        )
        .get(caseId, questionId, actorId) as { v: number | null };
      return row.v ?? 0;
    },

    answersVersion(caseId) {
      const row = db.prepare(`SELECT answers_version FROM cases WHERE case_id = ?`).get(caseId) as
        | { answers_version: number }
        | undefined;
      return row?.answers_version ?? 0;
    },

    getRead(caseId, attorneyId) {
      const row = db
        .prepare(`SELECT seen_version, read_at FROM attorney_reads WHERE case_id = ? AND attorney_id = ?`)
        .get(caseId, attorneyId) as { seen_version: number; read_at: string } | undefined;
      return row ? { seenVersion: row.seen_version, readAt: row.read_at } : undefined;
    },

    setRead(caseId, attorneyId, seenVersion, now) {
      // MAX keeps the marker from moving backwards if two opens race.
      db.prepare(
        `INSERT INTO attorney_reads (case_id, attorney_id, seen_version, read_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (case_id, attorney_id) DO UPDATE SET
           seen_version = MAX(seen_version, excluded.seen_version), read_at = excluded.read_at`,
      ).run(caseId, attorneyId, seenVersion, now);
    },

    insertSuggestion(caseId, extractionId, documentId, s) {
      db.prepare(
        `INSERT INTO suggestions (extraction_id, question_id, case_id, document_id, value_json, confidence, evidence)
         VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      ).run(extractionId, s.questionId, caseId, documentId, JSON.stringify(s.value), s.confidence, s.evidence);
    },

    markProcessed(kind, key) {
      const result = db.prepare(`INSERT INTO processed (kind, key) VALUES (?, ?) ON CONFLICT DO NOTHING`).run(kind, key);
      return result.changes === 1;
    },

    insertDraft(caseId, fingerprint, answers) {
      const result = db
        .prepare(`INSERT INTO drafts (case_id, fingerprint, answers_json) VALUES (?, ?, ?)`)
        .run(caseId, fingerprint, JSON.stringify(answers));
      return Number(result.lastInsertRowid);
    },

    setDraftRequestId(id, draftRequestId) {
      db.prepare(`UPDATE drafts SET draft_request_id = ? WHERE id = ?`).run(draftRequestId, id);
    },

    latestDraft(caseId) {
      const row = db.prepare(`SELECT * FROM drafts WHERE case_id = ? ORDER BY id DESC LIMIT 1`).get(caseId) as
        | DraftDbRow
        | undefined;
      return row ? toDraft(row) : undefined;
    },

    findDraft(byId, byRequestId) {
      const row = (
        byId !== undefined
          ? db.prepare(`SELECT * FROM drafts WHERE id = ?`).get(byId)
          : db.prepare(`SELECT * FROM drafts WHERE draft_request_id = ?`).get(byRequestId)
      ) as DraftDbRow | undefined;
      return row ? toDraft(row) : undefined;
    },

    markDraftReceived(id, documents, now) {
      const result = db
        .prepare(`UPDATE drafts SET documents_json = ?, received_at = ? WHERE id = ? AND received_at IS NULL`)
        .run(JSON.stringify(documents), now, id);
      return result.changes === 1;
    },

    shownDraft(caseId) {
      const row = db
        .prepare(`SELECT * FROM drafts WHERE case_id = ? AND received_at IS NOT NULL ORDER BY id DESC LIMIT 1`)
        .get(caseId) as DraftDbRow | undefined;
      return row ? toDraft(row) : undefined;
    },

    markNotified(id, now) {
      const result = db
        .prepare(`UPDATE drafts SET notified_at = ? WHERE id = ? AND notified_at IS NULL`)
        .run(now, id);
      return result.changes === 1;
    },

    close() {
      db.close();
      for (const suffix of ['', '-wal', '-shm']) rmSync(file + suffix, { force: true });
    },
  };
  return store;
}
