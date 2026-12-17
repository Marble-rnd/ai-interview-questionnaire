# Agent rules for this repo

These decisions are agreed. Follow them; don't redesign them. If a task seems to need a change here, stop and ask.

## A. Scope
- Work in **TypeScript only** (`typescript/`). Ignore `python/`.
- Never edit `typescript/src/harness/**` or the existing files in `typescript/test/**`. New test files are allowed.
- `src/contracts.ts` and `src/client-app.ts` may change **only** as listed in section D.
- Use `deps.clock` for time and timers. Never use `Date.now`, `new Date()`, `setTimeout` or `setInterval` in the service.

## B. Decisions
- **Storage:** SQLite through `better-sqlite3` (synchronous; `node:sqlite` doesn't exist on Node 20, which this project runs on), in `src/store.ts`, the only module that runs SQL. One DB file per test in `os.tmpdir()/<namespace>.db`, deleted in `close()`. In production this is Postgres, with `SELECT … FOR UPDATE` on the case row.
- **Ordering client saves:** the client sends `clientSeq`, which increases per app and is assigned after the debounce. The server ignores a save whose `clientSeq` is less than or equal to the last one applied to that question.
- **Idempotent submit:** the client sends `submissionId`, one per tap. A submission ID seen before is a no-op.
- **Statuses:**
  - `in_progress`: everything is editable.
  - `submitted`: nothing is editable.
  - `changes_requested`: only the sent-back questions are editable.
- **Send-back** is allowed only from `submitted`.
- **Attorney edit permissions** are out of scope: attorney edits are allowed in any status.
- **Holding drafts while documents are processing** ("wip") is out of scope, for now.
- **AI suggestions:**
  - Always stored.
  - They fill only questions with no answer row, and only while the status is `in_progress`.
  - The first AI result wins.
  - AI never overwrites a client or attorney value, including a value a person cleared on purpose.
- **Drafts:**
  - Requested right away (no debounce timer) on submit, and on an attorney edit while `submitted`.
  - Skipped if the newest draft already has the same answers fingerprint.
- **Every answer change** goes through `store.writeAnswer`, which updates `answers` **and** appends to `answer_events` in the same transaction. No other path writes answers.
- **Attorney "read"** means `openAttorneyView(caseId, attorneyId)` only.
  - Each call returns the changes since that attorney's last read and moves the read marker, in one transaction.
  - `getAttorneyView` has no side effects. The harness calls it after every event.
  - Changes hide the attorney's own edits.
  - Each change shows the value the attorney last knew (`previousValue`), the current value, who made the latest change and when.

## C. Invariants an agent must not break
- `isCurrent` is **computed on read** as `draft.fingerprint === fingerprint(current answers)`. Never store it.
- The fingerprint drops `null` and `""` values and sorts the keys.
- The attorney sees the received draft with the highest request order. Older late callbacks are never shown.
- **Save first, notify second:** save the draft callback, then call `notifier.draftReady`. The notifier reads `getAttorneyView` straight away.
- Notify once per draft, guarded by `notified_at IS NULL`.
- **One transaction per handler.** External calls (`requestDraft`, `draftReady`) happen only after commit.
- **Outbox:** insert the draft row before calling `requestDraft`, and pass our ID in `metadata.draftId`.
- Repeated callbacks (`extractionId`, draft) and retried requests must be no-ops.

## D. Interfaces
- `AutoSaveRequest` gains `clientSeq: number`. `SubmitRequest` gains `submissionId: string`.
- New in `contracts.ts`:
  - `FieldChange { questionId; previousValue?; currentValue?; changedBy: { source; actorId }; changedAt }`
  - `AttorneyReadView extends AttorneyView { changedSinceLastRead: FieldChange[]; lastReadAt: string | null }`
  - `AnswersService.openAttorneyView(caseId, attorneyId): Promise<AttorneyReadView>`
- The actor ID in `answer_events` is `'client'`, `ai:<extractionId>`, or the attorney's ID.
- Every other existing contract stays as it is.

## E. Commands (run in `typescript/`)
- `npm test`: all tests
- `npm run test:basics` / `npm run test:races`
- `npm run typecheck`
