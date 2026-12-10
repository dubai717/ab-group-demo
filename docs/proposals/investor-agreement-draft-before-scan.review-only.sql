CREATE OR REPLACE FUNCTION ab.investor_registry_link_guard()RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$BEGIN
 IF TG_TABLE_NAME='investor_agreement_series'THEN
  IF NOT EXISTS(SELECT 1 FROM ab.investor_agreements a WHERE a.id=NEW.agreement_id AND a.tenant_id=NEW.tenant_id AND a.investor_id=NEW.investor_id AND a.company_id IS NOT DISTINCT FROM NEW.company_id AND a.currency=NEW.currency)THEN RAISE EXCEPTION 'investor agreement scope mismatch' USING ERRCODE='23514';END IF;
 ELSIF TG_TABLE_NAME='investor_agreement_versions'THEN
  IF NOT EXISTS(SELECT 1 FROM ab.document_versions v JOIN ab.documents d ON d.id=v.document_id AND d.tenant_id=v.tenant_id JOIN ab.investor_agreement_series s ON s.company_id IS NOT DISTINCT FROM d.company_id AND s.tenant_id=d.tenant_id WHERE v.id=NEW.document_version_id AND v.tenant_id=NEW.tenant_id AND s.id=NEW.series_id AND v.scan_status IN ('pending','clean')AND v.mime IN('application/pdf','image/png','image/jpeg','image/webp'))THEN RAISE EXCEPTION 'valid independent version document required' USING ERRCODE='23514';END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM ab.document_versions v JOIN ab.documents d ON d.id=v.document_id AND d.tenant_id=v.tenant_id WHERE v.id=NEW.version_id AND v.tenant_id=NEW.tenant_id AND d.user_id=NEW.created_by AND v.scan_status='clean')THEN RAISE EXCEPTION 'owned scanned profile document required' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;
END$$;

CREATE FUNCTION ab.investor_approval_requires_clean_document() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM ab.investor_agreement_versions v
  JOIN ab.document_versions d ON d.id=v.document_version_id AND d.tenant_id=v.tenant_id
  WHERE v.id=NEW.version_id AND v.series_id=NEW.series_id AND v.tenant_id=NEW.tenant_id
   AND d.scan_status='clean'
   AND NOT EXISTS (SELECT 1 FROM ab.audit_events e
    WHERE e.tenant_id=d.tenant_id AND e.entity_type='document'
     AND e.entity_id=d.document_id::text AND e.action='attachment_withdrawn')
 ) THEN
  RAISE EXCEPTION 'scanned agreement document required at approval' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION ab.investor_approval_requires_clean_document() FROM PUBLIC;
CREATE TRIGGER investor_approval_requires_clean_document
 BEFORE INSERT ON ab.investor_version_approvals
 FOR EACH ROW EXECUTE FUNCTION ab.investor_approval_requires_clean_document();
