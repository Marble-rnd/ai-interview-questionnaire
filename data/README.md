# Case data

Both language versions read these files.

## `questionnaire.json`

Eight questions from the intake for a California agreed divorce with children. Each one fills a court form:

- **FL-100** (Petition: Marriage): marriage and separation dates, the child's name and date of birth
- **FL-150** (Income and Expense Declaration): parenting-time split, employer, the client's gross monthly income, an estimate of the other party's income

## `case-lindqvist.json`

One real case. Every person has a fictional identity; dates, amounts and the court are real.

- `answersAsFiled`: the values that ended up on the filed FL-100 and FL-150 drafts.
- `documents`: two documents the client uploaded on the night he filled the questionnaire (2026-09-06/07), with what the AI extractor reads from each:
  - the payslip gives the employer name (in capitals, as printed) and **$8,967**, the gross pay for the last full month;
  - the 2025 tax return gives **$8,225.75**: last year's W-2 wages of $98,709, divided by 12.

The client's own answer for monthly income is **$9,360**. Three sources give three different numbers, and each is right about something. That is normal in intake. Your service has to decide which one the court form shows.
