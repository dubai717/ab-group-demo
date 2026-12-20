-- Catalogue only. No role, account, template or grant is changed.
BEGIN;
INSERT INTO ab.permissions(id) VALUES
  ('manage_company_documents'), ('activate_company'), ('deactivate_company')
ON CONFLICT (id) DO NOTHING;
COMMIT;
