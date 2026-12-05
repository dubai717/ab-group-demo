-- Register scoped ledger read permissions without assigning them.
BEGIN;
INSERT INTO ab.permissions(id)
VALUES ('ledger_collection_report_view'), ('ledger_custody_view')
ON CONFLICT DO NOTHING;
COMMIT;
