# S01-021 — Training imports

Use the owner session in the intended register. Select the company where applicable. Never use production data in tests. Verify the preview and obtain owner approval before committing any real batch. Reconcile every batch across companies before final closure of a register.

* Customers — prepare MDB/ACCDB on a trusted workstation using the commands below. Verify the private export and select the **prepared folder** including the manifest and attachments. The source upload alone does not create customers. Re-select the identical files to resume interrupted uploads. Confirm the original numbers, status and attachment counts. Missing affiliations stay empty.
* Vehicles — upload UTF-8 JSONL after importing customers. Each line needs the actual company UUID and original vehicle and customer references. Example with synthetic values only

      {"kind":"vehicles","companyId":"00000000-0000-4000-8000-000000000001","fileNumber":"800101","customerFileNumber":"717031","vehicleType":"Bus","financeType":"cash","currency":"AED","plate":"0043","status":"Terminated"}

* Financial registers — select historical JSONL in invoices, receipts, vouchers or deposits. Use the matching kind (invoice, receipt, voucher, deposit), original sourceKey, ISO date, decimal amount as text, currency and companyId. Include customerNumber, vehicleNumber and links when present. Import referenced documents first. Preserve additional fields in raw. Historical rows do not post to cash, bank or revenue. Example

      {"kind":"receipt","companyId":"00000000-0000-4000-8000-000000000001","sourceKey":"RV-007","date":"2020-03-01","amount":"25.00","currency":"AED","customerNumber":"717031","vehicleNumber":"800101","links":[{"kind":"invoice","reference":"INV-009"}]}

Deployment requires training migration 044 and TRAINING_IMPORT_STORAGE_SECRET for the training project only. Keep the server credential out of the client. Keep working files encrypted and private.

## Local preparation notes from the preflight stage

No identifiers, archives, source-file fingerprints, or extracted files belong in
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
- Explicit input ceilings: 2 GiB Access file, 10,000 records, 20,000 attachments,
  2 GiB total upload including metadata. Exceeding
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

## Historical preflight checklist and revision history

The following snapshots describe earlier commits. Use the instructions at the top of this page for current behavior.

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

### Revision 2 — section-local, owner-only source intake (draft)

Owner direction: do not create a new migration UI or general-purpose import
module. Keep the existing import action in Customers and Vehicles and use
individual actions in Invoices, Receipts (collection), Payment Vouchers and
the existing deposit register. Shared implementation is internal only.
Each register is to be initially imported once per independent environment,
with multiple batches and resumption before final owner reconciliation.

Implemented in this revision:

- Owner-only authorization for current customer, vehicle and invoice/receipt/
  voucher/deposit import routes, including the older synthetic paths, source
  downloads and template/report endpoints. Check current owner identity before
  generic request-dedup replay; delegated import permissions alone are insufficient.
- Existing customer and vehicle action hidden from non-owners, and financial
  import actions moved to their respective sections. Existing small import
  workbench behavior retained for regression testing; it is not suitable for a
  full historical migration.
- Verified, resumable 4 MiB source transfer per register; bounded to 2 GiB or
  an explicitly lower configured quota. Each part is SHA-256 checked, encrypted
  with authenticated encryption and bound to tenant, owner, section, session,
  file and index. Reject wrong, missing, conflicting or corrupt parts. File
  bytes are streamed only to explicitly authorized downstream consumers;
  sealed manifest is not a database commit. Resume re-checks previously sent
  part hashes against the owner's selected file. No client localStorage.
- An optional **explicitly private, persistent, encrypted-access volume**
  (not ordinary Auth-project storage) must exist before the new API is enabled.
  The deployment configuration is intentionally unset. The root must already
  exist, have restrictive OS permissions (0700), and contain a scope file named
  `scope` with the exact environment marker. Set `LEGACY_IMPORT_PRIVATE_ROOT`
  only after independent destination, retention, disk-capacity and backup
  review. Local scope is `ab-group-local-legacy-source-v1`; the protected
  training runtime uses `ab-group-training-legacy-source-v1`. Staging additionally requires explicit
  `LEGACY_IMPORT_PRIVATE_VOLUME_APPROVED=true` after this review. The default
  is fail-closed. The application must not provision a storage resource or
  enable a paid service automatically.
- Local, read-only Access inspection for vehicle and financial source tables;
  requires explicit original reference field, preserves text/leading zeros,
  original amount/date/notes, linked attachment metadata and byte digests.
  Source maximum 2 GiB; up to 10,000 media-bearing or 100,000 text-only rows
  in the standalone reader. The listener never parses a whole large Access
  file in an HTTP request. The local tool needs a sufficiently provisioned
  private machine. The fixed 45-field customer schema is unchanged.

Synthetic checks cover restart/resume, tampering, partial uploads, changed
chunk content, tenant/section/owner isolation and the same chunk endpoint for
large vehicle/customer and financial sources. Local tests do not establish
storage capacity or PostgreSQL/browser end-to-end readiness for the real data.

### Explicit remaining gates (do not merge or deploy as completed)

- Connect sealed source to durable, bounded format-specific extraction and
  owner preview, including large Access and XLSX / CSV. Store actual legacy
  originals through a verified training-only restricted document path; an
  encrypted source upload alone is not an imported customer or document.
- Implement the group-scope, no-residence-company customer model, legacy
  field/status/phone preservation and original document classification with
  scanning / review. Do not pretend legacy status hints are canonical values.
- Add vehicle source schema mapping once the real source is available;
  validate old number, customer association, company, registration, original
  documents, and prohibit any new financing or billing side effect.
- For historical accounts, retain original reference, serial and accounting
  dates and reconcile original balances and joins. Existing invoice import
  derives issue date from today and receipt/voucher workflows can simulate or
  create new money movements; they must not be used as assumed historic
  postings without dedicated historical mapping and reconciliation.
- Introduce a **separate, per-environment and per-register finalization marker**
  only after all company datasets, accepted exceptions and reconciled records
  have been verified. A sealed uploaded file or first completed batch is NOT
  a finalization marker. Disallow new initial jobs after finalization, permit
  secure read-only results; repair/reopen requires an independently approved
  procedure. This finalization and source-to-register consumer remain open.
- Run full synthetic DB and browser regression on protected CI, then obtain
  owner deployment approval. Do not use real data in CI or import before an
  independently verified private destination and dry run.

### Revision 3 — verified binary document boundary and textual preview (draft)

- Inspection of the independent training deployment found a service with
  512 MiB RAM, no attached persistent disk, and a training Storage project
  without any buckets. Loading an entire large Access file on that service
  is not a safe design. Offline preparation on an adequately provisioned
  private machine, with verified bounded chunks, is the candidate path.
- `training-legacy-storage.ts` implements the proposed training-only binary
  object boundary. Explicitly approved training origin and bucket are pinned,
  actual private bucket metadata is checked before any operation, and bytes
  are encrypted with AES-GCM including the tenant, section, session,
  attachment, part number, original length and digest as associated data.
  A 4 MiB part adds 28 bytes rather than base64 expansion; write-once retries
  verify the complete decrypted original against its digest. Redirects,
  wrong destinations, public bucket, corrupt objects and cross-object reuse
  fail closed. It is tested with synthetic HTTP responses ONLY: no bucket
  has been provisioned, no credentials configured, no real attachment
  transferred, and this boundary is not yet connected to customer files.
- The sealed source consumer can preview strict UTF-8 CSV with an explicitly
  selected original reference and delimiter, streaming bounded source chunks
  and computing source/row digests, row and per-column blank counts and
  duplicate/blank reference counts. Exact textual references, Arabic values,
  leading zeros and quoted multiline cells are retained in the source.
  Preview is not a business-field mapping or a committed row. Its explicit
  limits are 128 MiB, 100,000 rows and 200 columns. XLSX and Access server
  preview, archive association, and the canonical commit path remain open.
- Local Access bundle validation now rechecks the full scalar schema, original
  IDs, status hints, unset operating company, attachment linkage and ordering,
  detected byte formats, chunk sizes, and independently recomputed manifest
  totals. The manifest digest by itself does not authenticate source identity;
  compare to source and obtain separate owner approval before actual commits.
- Verify existing training Storage inclusion/quota and obtain independent
  review of private bucket, separate service secret, retention/backup, and
  required storage capacity (including future vehicle originals). No paid
  disk, service or increase in quota is authorized by this implementation.
  Do not store any real records in Actions artifacts, the original Supabase
  project's bucket, public storage, or a temporary Render filesystem.

All earlier remaining acceptance gates continue to apply. This is a draft,
not a readiness declaration. The real storage/DB integration, protected
schema change for unassigned customers, canonical financial mapping,
single-initial-import finalization, independent security review and protected
deployment remain blocking requirements.

Revision 4 adds a local, non-committing customer field projection for the
known Access schema. Preserve every source value and old number, recognize
confirmed legacy spelling variants of owner/driver and ended/active status,
keep other types/statuses unclassified rather than fabricate a default,
treat explicit source nil/none residence placeholders as no residence
company (raw value retained), and never assign an operating company. Keep
legacy phones unverified, exact spelling of genuine residence names,
ambiguous date strings for review, source document/link references, and
salary/financial source values without accounting effects. This is a
candidate mapping, not a canonical customer payload or an approval to
commit. The nullable operating-company, unknown status/type, blank-name and
document authorization model must be completed and independently tested.
