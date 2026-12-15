# Owner billing and department consolidation

## One-time owner action after review

In Personnel → Administrative units, choose **توحيد العلاقات العامة** and confirm. No schema migration or direct SQL writes are required. The operation uses the tenant directory lock and the request transaction. It reuses the active Public relations unit in the same scope and company. Where only the approved type exists, the current unit keeps its ID and company and adopts the PR name and type. An ambiguous, inactive or cross-company group target or conflicting managers blocks the change. Review these conflicts before retrying.

Check the directory, user access filters, employee links and open tasks. The previous unit profile is kept under department-history in tenant settings and linked to a department_unified audit event. Completed task sources and historical grant records remain intact. Repeating the action after success finds no remaining source. Do not reactivate an unrelated company unit to resolve a group assignment.

## Isolated acceptance case

An assigned employee records the vehicle on approved investor request 7, customer file 5. The owner opens the request and selects [بدء الفوترة](start-billing.png), checks the [schedule](billing-plan.png) and chooses the first day of a permitted month. The owner can approve registration and bill from the financed request while ownership and insurance images are missing or pending scan. Required vehicle fields, dates, financial controls and final closure checks still apply. Registration approval, invoice issue, completion of the relevant tasks and custody settlement share one transaction. Final closure review stays separate.

Run against the repository's disposable local PostgreSQL fixture with Chromium and Playwright installed.

```sh
node --import tsx --test --test-concurrency=1 backend/tests/relations.test.ts backend/tests/directory-status.test.ts
AB_CUSTODY_BROWSER=1 node --import tsx --test --test-name-pattern='cycle-browser-billing' backend/tests/funding-balances.test.ts
```

The test injects a failure on installment two and checks zero invoices, open work and held custody. It then issues ten AED 1,000.00 installments from April 2026 to January 2027, checks all due dates and verifies that a second submission cannot issue a second contract or settle custody again.

## Owner action queue and file follow-up

- [Owner queue](owner-action.png) · [Mobile Arabic](owner-mobile.png) · [Mobile English](owner-en.png)
- [Posting rollback](failed-billing.png) · [Invoice link](issued.png) · [Document task](documents.png) · [Request history](action-history.png)

All screenshots use disposable fixture data. Prior assignment rows remain in history. The employee queue drops obsolete registration and billing actions when the financed vehicle exists. The owner queue derives the next action from the request, including already registered vehicles. Successful billing completes the original tasks in the same transaction as the invoices and custody settlement.

A single source key per request tracks both documents. The application checks current attachments on upload, withdrawal and restore. The existing personnel follow-up job reconciles asynchronous verdicts. Scanning runs with its existing separate permissions. The first active authorized collector by employee number within the company work scope is used, retaining the current eligible assignee on subsequent checks. If there is no eligible collector, billing succeeds, the owner sees a warning and the personnel job retries assignment. There is no schema migration or data backfill.

The browser case also checks the preserved first date after failure, navigation to the invoices, one owner action for request 7, a separate collection task for file 5, a pending scan, a missing image, prior assignment history and repeated follow-up after a clean verdict.
