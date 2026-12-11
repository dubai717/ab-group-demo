ALTER TABLE ab.vehicle_requests ADD COLUMN investor_agreement_version_id uuid;
ALTER TABLE ab.vehicle_requests ADD CONSTRAINT vehicle_request_investor_edition_fk
 FOREIGN KEY (tenant_id, investor_agreement_version_id) REFERENCES ab.investor_agreement_versions(tenant_id,id);

CREATE FUNCTION ab.vehicle_investor_version_pin_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.investor_agreement_version_id IS NOT NULL THEN
  IF NEW.investor_agreement_version_id IS DISTINCT FROM OLD.investor_agreement_version_id THEN
   RAISE EXCEPTION 'investor agreement edition is pinned' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF NEW.investor_agreement_version_id IS NULL THEN RETURN NEW; END IF;

 IF NEW.finance_type<>'investor' OR NOT EXISTS (
   SELECT 1
   FROM ab.investor_agreement_versions v
   JOIN ab.investor_agreement_series s ON s.id=v.series_id AND s.tenant_id=v.tenant_id
   JOIN ab.investor_agreements a ON a.id=s.agreement_id AND a.tenant_id=s.tenant_id
   WHERE v.id=NEW.investor_agreement_version_id AND v.tenant_id=NEW.tenant_id
    AND a.state='Active' AND (a.company_id IS NULL OR a.company_id=NEW.company_id)
    AND v.id=(
     SELECT candidate.id
     FROM ab.investor_agreement_versions candidate
     JOIN ab.investor_version_approvals ap ON ap.version_id=candidate.id AND ap.tenant_id=candidate.tenant_id
     WHERE candidate.series_id=v.series_id AND candidate.tenant_id=v.tenant_id
      AND candidate.effective_on<=timezone('Asia/Dubai',now())::date
     ORDER BY candidate.effective_on DESC,candidate.version DESC LIMIT 1
    )
  ) THEN RAISE EXCEPTION 'effective investor agreement edition required' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION ab.vehicle_investor_version_pin_guard() FROM PUBLIC;
CREATE TRIGGER vehicle_investor_version_pin_guard BEFORE INSERT OR UPDATE OF investor_agreement_version_id
 ON ab.vehicle_requests FOR EACH ROW EXECUTE FUNCTION ab.vehicle_investor_version_pin_guard();

DO $$
DECLARE
 guard text;
 declaration text:='DECLARE expected uuid;root uuid;BEGIN';
 selector text:='ORDER BY v.effective_on DESC, v.version DESC LIMIT 1;';
BEGIN
 guard:=pg_get_functiondef('ab.investor_version_binding_guard()'::regprocedure);
 IF strpos(guard,declaration)=0 OR strpos(guard,selector)=0 THEN
  RAISE EXCEPTION 'unexpected investor funding version guard';
 END IF;
 guard:=replace(guard,declaration,'DECLARE expected uuid;root uuid;pinned uuid;BEGIN');
 guard:=replace(guard,selector,selector||'
 SELECT r.investor_agreement_version_id INTO pinned FROM ab.investor_funding_requests f
 JOIN ab.vehicle_requests r ON r.id=f.request_id AND r.tenant_id=f.tenant_id
 WHERE f.id=NEW.funding_id AND f.tenant_id=NEW.tenant_id;
 IF pinned IS NOT NULL THEN expected:=pinned; END IF;');
 EXECUTE guard;
END;
$$;
