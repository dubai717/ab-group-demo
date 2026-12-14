# Investor principal and custody review

The owner statement shows principal in custody, outstanding financing per beneficiary and remaining principal by currency. A funding reservation reduces available funds only. Clearing an installment changes the eligible amount under the pinned terms. It does not by itself replenish the central fund.

## Custody boundary

The designated group fund identifies the owner register. Operational company cash stays separate. Historical journals remain in place. A legacy receipt paired with its posted cancellation stays visible once with zero effect and no print action. Reconcile outstanding historical capital before changing its classification. Reassignment of a used custody register requires review.

## Posting rules

- Receipt and return between owner and investor append immutable custody movements only. Neither creates a company voucher or journal.
- At actual handover, reduce owner custody and debit representative custody against a financing payable in the beneficiary ledger. The same rule applies across companies.
- Adoption of a group financing invoice moves the scheduled principal from custody to receivables. Only the remainder can post income or output tax. Rescheduled principal and waivers affecting principal require accounting review. Existing booked invoices are unchanged.
- The collection workflow retains incoming cheque receipt, clearing and return. A settlement requires actual collections, unused principal entitlement, a company document and a funded collection bank account. The company payment debits the payable. The owner register increases by the same principal. The release links the allocation evidence, payment and custody entry in one transaction. A posted transfer cannot be undone by reversing only the release.
- A direct company payout follows voucher approval and bank clearing. It reduces the outstanding obligation and the investor's remaining principal, without a central cash deposit. A pending voucher reserves the same entitlement against reuse.
- A subsequent bank return does not undo an actual physical transfer. Reconcile any resulting shortfall against the returned cheque and recorded transfer before authorizing any compensating entry.

## Release dependency

Review docs/proposals/investor-principal-settlement.review-only.sql as 041 after 040. The existing release guard expects the agreement company on the document. Group agreements have no company. The proposed guard uses the beneficiary for group financing and requires a matching company payment and custody entry for new funding. Legacy settlements retain their original central journal checks. The protected controller must pin and rehearse this change against an isolated restored backup before deployment. No live migration is included in this review.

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
