-- Install only in the protected staging database. The scanner verdict remains unchanged.
ALTER TABLE ab.investor_version_approvals ADD COLUMN manual_unscanned boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION ab.investor_approval_requires_clean_document() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM ab.investor_agreement_versions v
  JOIN ab.document_versions d ON d.id=v.document_version_id AND d.tenant_id=v.tenant_id
  WHERE v.id=NEW.version_id AND v.series_id=NEW.series_id AND v.tenant_id=NEW.tenant_id
   AND ((d.scan_status='clean' AND NOT NEW.manual_unscanned)
        OR (d.scan_status='pending' AND NEW.manual_unscanned
            AND NEW.created_by::text=current_setting('ab.actor',true)
            AND ab.investor_registry_owner()))
   AND NOT EXISTS (SELECT 1 FROM ab.audit_events e
    WHERE e.tenant_id=d.tenant_id AND e.entity_type='document'
     AND e.entity_id=d.document_id::text AND e.action='attachment_withdrawn')
 ) THEN
  RAISE EXCEPTION 'scanned agreement document required at approval' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION ab.investor_version_binding_guard()RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$DECLARE expected uuid;root uuid;BEGIN
 SELECT s.agreement_id INTO root FROM ab.investor_agreement_versions v JOIN ab.investor_agreement_series s ON s.id=v.series_id AND s.tenant_id=v.tenant_id WHERE v.id=NEW.version_id AND v.tenant_id=NEW.tenant_id;
 SELECT v.id INTO expected FROM ab.investor_agreement_versions v JOIN ab.investor_version_approvals ap ON ap.version_id=v.id AND ap.tenant_id=v.tenant_id JOIN ab.investor_agreement_series s ON s.id=v.series_id WHERE s.agreement_id=root AND s.tenant_id=NEW.tenant_id AND v.effective_on<=NEW.approved_on ORDER BY v.effective_on DESC LIMIT 1;
 IF expected IS DISTINCT FROM NEW.version_id OR NEW.approved_on<>(timezone('Asia/Dubai',now()))::date OR NOT EXISTS(SELECT 1 FROM ab.investor_funding_requests f WHERE f.id=NEW.funding_id AND f.tenant_id=NEW.tenant_id AND f.agreement_id=root)OR NOT EXISTS(SELECT 1 FROM ab.investor_agreement_versions v JOIN ab.document_versions d ON d.id=v.document_version_id JOIN ab.documents doc ON doc.id=d.document_id JOIN ab.investor_agreement_series sr ON sr.id=v.series_id JOIN ab.investor_agreements a ON a.id=sr.agreement_id WHERE v.id=NEW.version_id AND v.tenant_id=NEW.tenant_id AND (d.scan_status='clean' OR (d.scan_status='pending' AND EXISTS(
  SELECT 1 FROM ab.investor_version_approvals approved
  WHERE approved.tenant_id=v.tenant_id AND approved.version_id=v.id AND approved.manual_unscanned
 ))) AND a.state='Active'AND NOT EXISTS(SELECT 1 FROM ab.audit_events ev WHERE ev.entity_type='document'AND ev.entity_id=doc.id::text AND ev.action='attachment_withdrawn')) THEN RAISE EXCEPTION 'current approved investor version required' USING ERRCODE='23514';END IF;RETURN NEW;
END$$;
