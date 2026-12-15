# Owner billing and department consolidation

## One-time owner action after review

In Personnel → Administrative units, choose **توحيد العلاقات العامة** and confirm. No schema migration or direct SQL writes are required. The operation uses the tenant directory lock and the request transaction. It reuses the active Public relations unit in the same scope and company. Where only the approved type exists, the current unit keeps its ID and company and adopts the PR name and type. An ambiguous, inactive or cross-company group target or conflicting managers blocks the change. Review these conflicts before retrying.

Check the directory, user access filters, employee links and open tasks. The previous unit profile is kept under department-history in tenant settings and linked to a department_unified audit event. Completed task sources and historical grant records remain intact. Repeating the action after success finds no remaining source. Do not reactivate an unrelated company unit to resolve a group assignment.

## Isolated acceptance case

An assigned employee records the vehicle on approved investor request 7, customer file 5. The owner opens the request and selects [بدء الفوترة](start-billing.png), checks the [schedule](billing-plan.png) and chooses the first day of a permitted month. Pending registration requires clean ownership and insurance documents. Registration approval, invoice issue, completion of the relevant tasks and custody settlement share one transaction. Final closure review stays separate.

Run against the repository's disposable local PostgreSQL fixture with Chromium and Playwright installed.

```sh
node --import tsx --test --test-concurrency=1 backend/tests/relations.test.ts backend/tests/directory-status.test.ts
AB_CUSTODY_BROWSER=1 node --import tsx --test --test-name-pattern='cycle-browser-billing' backend/tests/funding-balances.test.ts
```

The test injects a failure on installment two and checks zero invoices, open work and held custody. It then issues ten AED 1,000.00 installments from April 2026 to January 2027, checks all due dates and verifies that a second submission cannot issue a second contract or settle custody again.
