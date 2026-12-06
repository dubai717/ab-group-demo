-- Register assignment-scoped collection follow-up without granting it automatically.
BEGIN;
INSERT INTO ab.permissions(id) VALUES ('ledger_assigned_followup') ON CONFLICT DO NOTHING;
COMMIT;
