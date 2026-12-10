BEGIN;

CREATE FUNCTION ab.investor_draft_document_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, ab AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'immutable investor agreement history' USING ERRCODE = '23514';
  END IF;

  IF (to_jsonb(NEW) - 'document_version_id') IS DISTINCT FROM (to_jsonb(OLD) - 'document_version_id')
    OR EXISTS (SELECT 1 FROM ab.investor_version_approvals a
               WHERE a.tenant_id = OLD.tenant_id AND a.version_id = OLD.id)
    OR NOT EXISTS (
      SELECT 1
      FROM ab.document_versions v
      JOIN ab.documents d ON d.id = v.document_id AND d.tenant_id = v.tenant_id
      JOIN ab.investor_agreement_series s ON s.id = NEW.series_id AND s.tenant_id = v.tenant_id
      WHERE v.id = NEW.document_version_id AND v.tenant_id = NEW.tenant_id
        AND v.scan_status IN ('pending', 'clean')
        AND v.mime IN ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')
        AND CASE WHEN s.company_id IS NULL
            THEN d.company_id IS NULL AND d.user_id = nullif(current_setting('ab.actor', true), '')::uuid
            ELSE d.company_id = s.company_id END
    ) THEN
    RAISE EXCEPTION 'only a draft agreement attachment may be replaced' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION ab.investor_draft_document_guard() FROM PUBLIC;
DROP TRIGGER immutable_history ON ab.investor_agreement_versions;
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON ab.investor_agreement_versions
FOR EACH ROW EXECUTE FUNCTION ab.investor_draft_document_guard();

GRANT UPDATE (document_version_id) ON ab.investor_agreement_versions TO ab_runtime;
CREATE POLICY owner_replace_draft_document ON ab.investor_agreement_versions
FOR UPDATE TO ab_runtime USING (ab.investor_registry_owner())
WITH CHECK (ab.investor_registry_owner());

-- Multiple approvals can share a business date. The newer edition wins for new financing.
DO $$
DECLARE
  date_constraint name;
  binding_guard text;
BEGIN
  SELECT conname INTO STRICT date_constraint
  FROM pg_constraint
  WHERE conrelid = 'ab.investor_version_approvals'::regclass
    AND contype = 'u'
    AND pg_get_constraintdef(oid) = 'UNIQUE (tenant_id, series_id, effective_on)';
  EXECUTE format('ALTER TABLE ab.investor_version_approvals DROP CONSTRAINT %I', date_constraint);

  binding_guard := pg_get_functiondef('ab.investor_version_binding_guard()'::regprocedure);
  IF strpos(binding_guard, 'ORDER BY v.effective_on DESC LIMIT 1') = 0 THEN
    RAISE EXCEPTION 'unexpected investor funding version selector';
  END IF;
  EXECUTE replace(binding_guard, 'ORDER BY v.effective_on DESC LIMIT 1',
                                 'ORDER BY v.effective_on DESC, v.version DESC LIMIT 1');
END;
$$;

COMMIT;
