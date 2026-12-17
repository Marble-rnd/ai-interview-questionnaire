# Case data

Both language versions read these files.

## `questionnaire.json`

Eight questions from the intake for a California agreed divorce with children. Each one fills a court form:

- **FL-100** (Petition: Marriage): marriage and separation dates, the child's name and date of birth
- **FL-150** (Income and Expense Declaration): parenting-time split, employer, the client's gross monthly income, an estimate of the other party's income

## `case-lindqvist.json`

One real case. Every person has a fictional identity; dates, amounts and the court are real.

- `answersAsFiled`: the values that ended up on the filed FL-100 and FL-150 drafts.
- `documents`: two documents the client uploaded on the night he filled the questionnaire (2026-09-06/07), and what the AI extractor reads from each:
  - the payslip gives the employer name (in capitals, as printed) and **$8,967**, the gross pay for the last full month;
  - the 2025 tax return gives **$8,225.75**: last year's W-2 wages of $98,709, divided by 12.
- `exampleDrafts`: the real drafts the drafting service produced for this case.

The client's own answer for monthly income is **$9,360**. Three sources give three different numbers, and each is right about something. That is normal in intake. Your service has to decide which one the court form shows.

## `documents/`

The real files behind the fixtures, for context. **The tests don't read them.** The fake AI extractor and the fake drafting service use the fixtures above, so you don't need to parse a PDF.

| File | What it is | Where it appears in the exercise |
|---|---|---|
| `2025_taxreturn_1.pdf` | The client's 2025 federal and state tax return (85 pages, re-rendered as text with identities replaced; the figures are unchanged). Form 1040 line 1a: wages $98,709. | Input to the AI extractor: `doc_tax_return_2025` |
| `initial_draft_fl_100.pdf` | The real auto-drafted FL-100 petition. A fillable PDF: the answers are **form-field values** (the text layer is the blank form). | What the drafting service produces |
| `initial_draft_fl_150.pdf` | The real auto-drafted FL-150 income and expense declaration. Also fillable: employer, $9,360 gross per month, other party ~$19,496.53, parenting time 50% / 50%. | What the drafting service produces |

The payslip (`doc_payslip_2026_09_05`) is in the case timeline, but it is not part of the anonymised data set, so only its fixture is here.

The fake drafting service renders a short text version of these forms (see `renderDraft` / `render_draft`), so the tests can compare a draft with the answers it was built from.
