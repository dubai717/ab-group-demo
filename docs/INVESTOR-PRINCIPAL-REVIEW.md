# Investor principal and custody review

The owner statement shows principal in custody, outstanding financing per beneficiary and remaining principal by currency. A funding reservation reduces available funds only. Clearing an installment changes the eligible amount under the pinned terms. It does not by itself replenish the central fund.

## Accounting decision before release

Confirm the legal obligor on unallocated cash with the executed group agreement and the fund mandate. The group designation determines eligibility and does not identify that obligor. This draft retains the existing fund ledger entity and archives receipts and returns separately from operating vouchers. No historical rows are rewritten. If the mandate requires another entity, first reconcile the original receipt, bank/cash custody, affected funding and returns. Obtain approval for linked compensating entries in an open period, with the original journal, evidence, actor and reason retained. Reconcile both ledgers and the investor statement before accepting any correction.

## Posting rules

- A deposit increases cash and investor capital payable. An unused cash return reverses these balances. Neither posts income.
- When the fund and beneficiary share a ledger, the funding journal moves the investor liability from custody to a financing payable and cash to representative custody. Across companies, the original due-to and due-from entries track the obligation. The request and investor identify the funding.
- Adoption of a group financing invoice moves the scheduled principal from custody to receivables. Only the remainder can post income or output tax. Rescheduled principal and waivers affecting principal require accounting review. Existing booked invoices are unchanged.
- The collection workflow retains incoming cheque receipt, clearing and return. A settlement requires actual collections, unused principal entitlement, a company document and a funded collection bank account. The company payment debits the payable. The central journal debits cash and credits the custody liability or due-from. The release links the allocation evidence, payment and journal in one transaction. A posted transfer cannot be undone by reversing only the release.
- A direct company payout follows voucher approval and bank clearing. It reduces the outstanding obligation and the investor's remaining principal, without a central cash deposit. A pending voucher reserves the same entitlement against reuse.
- A subsequent bank return does not undo an actual physical transfer. Reconcile any resulting shortfall against the returned cheque and recorded transfer before authorizing any compensating entry.

## Release dependency

Review docs/proposals/investor-principal-settlement.review-only.sql as 041 after 040. The existing release guard expects the agreement company on the document. Group agreements have no company. The proposed guard uses the beneficiary for group financing and requires a matching company payment and posted central cash entry. The protected controller must pin and rehearse this change against an isolated restored backup before deployment. No live migration is included in this review.

## Synthetic acceptance in AED

The second investor starts with 3,000 in the same fund. The tested schedule recovers principal first. Each 3,000 collection is a partial installment within the unrecovered principal and has no fee or yield component.

| Event | Central fund | Owner custody for tested investor | Company payable | Remaining principal | Principal income |
|---|---:|---:|---:|---:|---:|
| Deposit | 103,000 | 100,000 | 0 | 100,000 | 0 |
| Financing | 83,000 | 80,000 | 20,000 | 100,000 | 0 |
| Cheque received, returned or cleared | 83,000 | 80,000 | 20,000 | 100,000 | 0 |
| Transfer 3,000 to custody | 86,000 | 83,000 | 17,000 | 100,000 | 0 |
| Return 1,000 from custody | 85,000 | 82,000 | 17,000 | 99,000 | 0 |
| Separate collection and direct payment of 3,000 | 85,000 | 82,000 | 14,000 | 96,000 | 0 |

Run backend/tests/funding-balances.test.ts against disposable PostgreSQL 17 with the local test fixture. The two variants exercise a shared ledger and separate companies.
