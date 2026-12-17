# Intake Questionnaire: Backend Exercise

## Context

You're joining a legal-tech company that delivers family-law and immigration services at consumer scale. Before an attorney can file a divorce petition, the client answers an intake questionnaire. Its answers fill the court forms.

> Clients answer an intake questionnaire. Answers come from three places: the client as they type, our AI that reads the documents the client uploaded, and the attorney during review. When answers are submitted or changed, we ask the drafting service for a new draft of the legal document. The attorney reviews the answers and the draft, and can ask the client to fix specific answers.

The three answer sources and the drafting service are fixed. You can't design them away. Ask us anything the prompt leaves open.

## The session

| Phase | Time | What you do |
|---|---|---|
| Design | ~30 min | Both user journeys, the data model, what can go wrong. No code. Show it any way you like: a whiteboard, a diagram tool, an HTML or Markdown file (AI help is fine), or just talk it through. |
| Build with AI | ~45 min | Build your design in this repo and make the tests pass. Use any AI coding tool you like. We want to see how you steer it. |
| Change | ~25 min | We give you a new requirement. You adapt the design and the code. |

## The inputs

Your service sits in the middle. Everything around it is simulated, and it behaves the way the real systems do.

| Input | What it does | How it behaves |
|---|---|---|
| **Client app auto-save** | Sends one save request per field change, after a short debounce | Mobile network: requests can be **delayed, reordered and retried** |
| **Client app submit** | The client taps "Submit" (or resubmits after fixing answers) | Same network |
| **AI extraction callback** | Suggested answers from a document the client uploaded | **Slow** (up to minutes), can **repeat**, can arrive **late** |
| **Attorney API** | Edit an answer, or send some answers back to the client | Direct calls |
| **Drafting service** | You send answers and get a `draftRequestId` back at once. The documents arrive later by callback. | **1–2 minutes**. Callbacks can **repeat** and arrive **out of order** |
| **Attorney notifier** | "Draft ready" email or push to the attorney | You decide when to call it |

## Deployment

The Answers service runs on Kubernetes, scaled by a horizontal pod autoscaler. Several replicas run at the same time, any replica can receive any request or callback, and replicas are added and removed as load changes.

The tests run one instance of your service. Production runs many.

## What you build

The inputs above are given: they are simulated in the repo, and you don't build them. You build the **Answers service** in the middle:

| Part | What it covers |
|---|---|
| **Answer store** | Your data model for the answers, and where you store it. |
| **Writes from three sources** | Handle client saves, AI suggestions and attorney edits. |
| **Questionnaire flow** | Submit, send answers back to the client, resubmit. What the client can edit at each step. |
| **Draft orchestration** | When to ask the drafting service for a draft, what to do with its callbacks, which draft the attorney sees, and when to tell the attorney it is ready. |
| **Two read views** | What the client sees, and what the attorney sees. |

Out of scope: HTTP, auth, real PDFs and a UI. The service is a module that the tests call directly.

## Pick a language

The same exercise exists in two languages. Pick one; the tests are the same.

| | TypeScript | Python |
|---|---|---|
| Folder | [`typescript/`](typescript/) | [`python/`](python/) |
| You build | `src/service.ts` | `src/questionnaire/service.py` |
| Client app | `src/client-app.ts` | `src/questionnaire/client_app.py` |
| Contracts | `src/contracts.ts` | `src/questionnaire/contracts.py` |
| Fakes (don't edit) | `src/harness/` | `src/questionnaire/harness/` |
| Tests | `test/` | `tests/` |
| Setup | `npm install` | `uv sync` |
| Run tests | `npm test` | `uv run pytest` |

Each folder has its own README with details.

## The tests

The tests drive your service through a simulated world on a **virtual clock**. A test says, for example, "the first save takes 900 ms, the second 40 ms", and the world delivers them in that order. Every run is the same, so no test is flaky.

- `basics` covers the happy paths: everything arrives once, in order.
- `races` covers what the inputs do every day: reordering, retries, late and repeated callbacks.
- Tests marked **stretch** are nice to have in 45 minutes.

All tests start red. After every event, the world also checks two promises to the attorney:

1. If the attorney's screen says the draft is current, the draft was built from the answers on that screen.
2. The attorney gets "draft ready" only for the draft they see, and only while it is current.

## Rules

- Use the injected `clock` for time and timers. Real timers never fire in the tests.
- Store the data in whatever you choose. You may install and run any database here; Docker is available. Be ready to explain the choice.
- Each test creates a new service and passes it `namespace`, a name unique to that test. If you store data outside the process, use it to keep tests apart (for example as a schema or key prefix), and release connections in `close()`.
- Don't change the fakes or the tests unless we agree on it.
- Explain your choices as you go. We care about your reasoning as much as about green tests.

## The data

`data/` holds one real case with every identity replaced: a California agreed divorce with a 14-year-old daughter. The questionnaire has 8 questions that feed the FL-100 (petition) and FL-150 (income and expense declaration) court forms. The AI fixtures come from the client's uploaded payslip and 2025 tax return. `data/documents/` holds the real tax return and the real FL-100 and FL-150 drafts for context; the tests don't read them. See [`data/README.md`](data/README.md).

## Confidentiality

The case comes from a real matter whose people were replaced with fictional identities. Any resemblance of a name, address or detail to a real person is coincidental; do not try to re-identify anyone.
