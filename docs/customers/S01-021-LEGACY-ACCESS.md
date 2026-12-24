# S01-021 — Legacy customer migration: preflight implementation (draft)

This is **not a live importer**, does not change the database, and must not be
merged as a completed customer migration. The current HTTP workbench limits and
company-scoped customer/document schema are unchanged. No real data, customer
identifiers, archives, source-file fingerprints, or extracted files belong in
Git, GitHub Actions, artifacts, logs, or public file storage.

## Implemented, local only

- Node 24, pinned mdb-reader 3.2.0; read only the explicitly selected customer
  table without executing Access macros. The legacy customer schema is explicit:
  38 scalar fields and seven attachment fields. Unknown schema fails closed.
- Preserve exact positive original file number; reject collisions, no automatic
  renumbering, and keep all rows including closed/blank/unknown statuses. Raw
  values are preserved, including spelling, blank names, malformed phone values,
  old residency company text, dates, notes, guarantor/driver/helper references,
  and historic amount fields (no ledger entries or financial balances created).
  Operating company is unset; hints are not canonical statuses.
- Index the attachment flat tables once to support larger ACCDB files. Preserve
  original attachment bytes, metadata, field, ordinal and customer association.
  Missing payloads remain explicitly missing; undecodable wrapper bytes remain
  distinct from decoded documents. BMP and other bytes are not discarded.
- Audit and private local bundle split document bytes in 4 MiB chunks, SHA-256
  for every chunk and file, and manifest digest. Verify complete files and
  association before exposing the output folder. No outbound requests.
  The digest detects corruption, not malicious rewriting of the bundle.
- Explicit input ceilings: 1 GiB Access file, 10,000 records, 20,000 attachments,
  128 MiB maximum decoded attachment, 2 GiB cumulative extracted bytes. Exceeding
  a limit must stop or preserve the encoded wrapper for manual review; no silent
  skipping. The original Access file remains authoritative.

## Local commands

Use synthetic files for automated testing:
```sh
npm run legacy:access:test
npm run legacy:access:prepare -- audit /private/Customers.accdb
npm run legacy:access:prepare -- export /private/Customers.accdb /private/new-bundle
npm run legacy:access:prepare -- verify /private/new-bundle
```

The bundle contains sensitive personal data in cleartext: export only to an
access-controlled, encrypted local volume, never a cloud-sync folder, Git
checkout, public URL, or CI. No export is necessary for an audit. POSIX modes
are restricted but Windows must use appropriate OS ACLs. Preserve the original
backup separately. CLI stdout prints aggregate counts only; errors intentionally
omit source names, paths and data. The audit is limited to records and their
linked attachments, not unrelated tables or deleted/unlinked records.

## Remaining protected application work and acceptance gates

1. Design a group-level customer ownership and authorization model so that
   customers with no residence-company remain legitimately unaffiliated.
   Existing company_id NOT NULL and company RLS cannot be relaxed or replaced
   with a dummy legal company. Test all connected customer/employee/document
   routes, account scopes, search, exports, and company-switching isolation.
   Preserve historical company strings; staff may resolve them later.
2. Add dedicated training-only restricted document storage, independently verify
   destination identity; do not reuse the original project's storage merely
   because the Auth configuration uses it. No public object URLs. Quarantine
   and scan originals; BMP may get a separately generated preview, not a
   replacement for original bytes. Keep unreadable/metadata-only entries visible
   in a review report. Storage access must be scoped to customer permissions.
3. Add owner-only staged manifest/chunk upload with bounded batches, encrypted
   metadata, durable resume, idempotent keys, explicit duplicate detection,
   hash validation on upload and retrieval, and auditable preview. Never post
   one huge base64 payload into the current workbench. No automatic finance
   postings, messages, or WhatsApp from imported legacy records.
4. Test on synthetic fixtures across the entire system: complete original
   numbers, blank/unknown status and telephone, no-legal-company customers,
   file association and exact hashes; cancellation, corruption, retries,
   duplicate conflicts, inaccessible documents, and unchanged existing data.
5. Only after reviewed protected deployment, verify active Render deploy and
   training database and storage identities. Show owner the dry-run counts and
   anomalies; explicit approval is required before customer inserts. After
   import reconcile every file number and attachment digest to source; report
   missing bytes rather than claiming they exist. Confirm restricted views and
   retain rollback evidence. S01-021 stays open until this end-to-end check.

The local tool alone cannot expand the existing production workbench limits or
allow staff to see the imported records. Do not use the existing general import
screen for this entire legacy dataset.
