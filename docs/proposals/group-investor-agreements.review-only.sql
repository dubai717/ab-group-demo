-- Group agreements have no company. A financing still belongs to the company
-- on the referenced vehicle request. Existing agreements keep their scope.
ALTER TABLE ab.investor_agreements ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE ab.investor_agreement_series ALTER COLUMN company_id DROP NOT NULL;

CREATE UNIQUE INDEX investor_group_series_scope
 ON ab.investor_agreement_series (tenant_id,investor_id,currency,scope)
 WHERE company_id IS NULL;

ALTER TABLE ab.investor_agreement_series
 ADD CONSTRAINT investor_series_agreement_tenant_fk
 FOREIGN KEY (tenant_id,agreement_id) REFERENCES ab.investor_agreements(tenant_id,id);

DO $$
DECLARE constraint_name name;
BEGIN
 SELECT conname INTO STRICT constraint_name FROM pg_constraint
 WHERE conrelid='ab.investor_funding_requests'::regclass
 AND confrelid='ab.investor_agreements'::regclass AND contype='f';
 EXECUTE format('ALTER TABLE ab.investor_funding_requests DROP CONSTRAINT %I', constraint_name);
END
$$;

ALTER TABLE ab.investor_funding_requests ADD COLUMN direct_cash boolean NOT NULL DEFAULT false;

ALTER TABLE ab.investor_funding_requests
 ADD CONSTRAINT investor_funding_agreement_tenant_fk
 FOREIGN KEY (tenant_id,agreement_id) REFERENCES ab.investor_agreements(tenant_id,id);

CREATE FUNCTION ab.investor_group_funding_scope_check() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.direct_cash IS DISTINCT FROM OLD.direct_cash THEN
   RAISE EXCEPTION 'direct funding source immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF NOT EXISTS(
  SELECT 1 FROM ab.investor_agreements a JOIN ab.vehicle_requests r ON r.tenant_id=a.tenant_id
  WHERE a.tenant_id=NEW.tenant_id AND a.id=NEW.agreement_id AND r.id=NEW.request_id
  AND r.company_id=NEW.company_id AND r.finance_type='investor'
  AND (a.company_id IS NULL OR a.company_id=NEW.company_id)
  AND (NOT NEW.direct_cash OR (a.company_id IS NULL AND ab.investor_registry_owner()))
 ) THEN
  RAISE EXCEPTION 'invalid investor financing company or agreement scope' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END
$$;

CREATE TRIGGER investor_group_funding_scope_check
 BEFORE INSERT OR UPDATE OF direct_cash ON ab.investor_funding_requests
 FOR EACH ROW EXECUTE FUNCTION ab.investor_group_funding_scope_check();

REVOKE ALL ON FUNCTION ab.investor_group_funding_scope_check() FROM PUBLIC;

CREATE OR REPLACE FUNCTION ab.investor_registry_link_guard()RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$BEGIN
 IF TG_TABLE_NAME='investor_agreement_series'THEN
  IF NOT EXISTS(SELECT 1 FROM ab.investor_agreements a WHERE a.id=NEW.agreement_id AND a.tenant_id=NEW.tenant_id AND a.investor_id=NEW.investor_id AND a.company_id IS NOT DISTINCT FROM NEW.company_id AND a.currency=NEW.currency)THEN RAISE EXCEPTION 'investor agreement scope mismatch' USING ERRCODE='23514';END IF;
 ELSIF TG_TABLE_NAME='investor_agreement_versions'THEN
  IF NOT EXISTS(SELECT 1 FROM ab.document_versions v JOIN ab.documents d ON d.id=v.document_id AND d.tenant_id=v.tenant_id JOIN ab.investor_agreement_series s ON s.company_id IS NOT DISTINCT FROM d.company_id AND s.tenant_id=d.tenant_id WHERE v.id=NEW.document_version_id AND v.tenant_id=NEW.tenant_id AND s.id=NEW.series_id AND v.scan_status='clean'AND v.mime IN('application/pdf','image/png','image/jpeg','image/webp'))THEN RAISE EXCEPTION 'scanned independent version document required' USING ERRCODE='23514';END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM ab.document_versions v JOIN ab.documents d ON d.id=v.document_id AND d.tenant_id=v.tenant_id WHERE v.id=NEW.version_id AND v.tenant_id=NEW.tenant_id AND d.user_id=NEW.created_by AND v.scan_status='clean')THEN RAISE EXCEPTION 'owned scanned profile document required' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;
END$$;

-- Group payouts are linked to one financing. Legacy capital refunds still
-- require their original receipt, as enforced by the source trigger.
DO $$
DECLARE constraint_name name;
BEGIN
 FOR constraint_name IN SELECT conname FROM pg_constraint
  WHERE conrelid='ab.investor_payouts'::regclass AND contype='c'
   AND (pg_get_constraintdef(oid) LIKE '%source_capital_operation_id%IS NOT NULL%'
        OR pg_get_constraintdef(oid) LIKE '%OR (funding_request_id IS NULL)%')
 LOOP
  EXECUTE format('ALTER TABLE ab.investor_payouts DROP CONSTRAINT %I',constraint_name);
 END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION ab.investor_financial_source_valid()RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$
DECLARE a ab.investor_agreements;fund ab.investor_funding_requests;op ab.finance_operations;v ab.finance_vouchers;bank_amount numeric;counter_amount numeric;BEGIN
 SELECT * INTO a FROM ab.investor_agreements WHERE id=NEW.agreement_id AND tenant_id=NEW.tenant_id;
 IF TG_TABLE_NAME='investor_capital_links'THEN
  SELECT * INTO op FROM ab.finance_operations WHERE id=NEW.operation_id AND tenant_id=NEW.tenant_id;
  IF op.status IS DISTINCT FROM 'Approved'OR op.kind IS DISTINCT FROM 'receipt'OR (a.company_id IS NOT NULL AND op.company_id IS DISTINCT FROM a.company_id) OR op.currency IS DISTINCT FROM a.currency OR(op.integration_refs->>'investorAgreementId')IS DISTINCT FROM a.id::text OR op.effective_on>(timezone('Asia/Dubai',now()))::date OR NOT EXISTS(SELECT 1 FROM ab.finance_chart ch WHERE ch.id=op.counterpart_id AND ch.tenant_id=NEW.tenant_id AND ch.kind='liability')OR(op.cheque_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ab.finance_cheques ch WHERE ch.id=op.cheque_id AND ch.status='Collected'))THEN RAISE EXCEPTION 'verified investor capital receipt required' USING ERRCODE='23514';END IF;
  SELECT coalesce(sum(e.debit-e.credit),0)INTO bank_amount FROM ab.finance_entries e JOIN ab.finance_chart ch ON ch.id=e.chart_id AND ch.tenant_id=e.tenant_id WHERE e.tenant_id=NEW.tenant_id AND e.operation_id=op.id AND ch.bank_account_id=op.bank_account_id;
  SELECT coalesce(sum(e.credit-e.debit),0)INTO counter_amount FROM ab.finance_entries e WHERE e.tenant_id=NEW.tenant_id AND e.operation_id=op.id AND e.chart_id=op.counterpart_id;
  IF bank_amount<>op.amount OR counter_amount<>op.amount THEN RAISE EXCEPTION 'investor receipt must be posted' USING ERRCODE='23514';END IF;
 ELSE
  SELECT * INTO v FROM ab.finance_vouchers WHERE id=NEW.voucher_id AND tenant_id=NEW.tenant_id;
  IF a.company_id IS NULL THEN
   SELECT * INTO fund FROM ab.investor_funding_requests
    WHERE tenant_id=NEW.tenant_id AND id=NEW.funding_request_id AND agreement_id=a.id;
   IF fund.id IS NULL OR v.company_id IS DISTINCT FROM fund.company_id
     OR NEW.source_capital_operation_id IS NOT NULL
     OR NEW.capital_source IS DISTINCT FROM (CASE WHEN NEW.kind='capital_refund' THEN 'collected_principal' ELSE NULL END)
     OR NOT EXISTS(SELECT 1 FROM ab.vehicles w JOIN ab.vehicle_funds vf ON vf.tenant_id=w.tenant_id AND vf.request_id=w.request_id
      WHERE w.tenant_id=NEW.tenant_id AND w.request_id=fund.request_id AND w.company_id=fund.company_id)
   THEN RAISE EXCEPTION 'group payout must follow the funded vehicle company' USING ERRCODE='23514';END IF;
  ELSIF v.company_id IS DISTINCT FROM a.company_id
    OR (NEW.kind='capital_refund') IS DISTINCT FROM (NEW.source_capital_operation_id IS NOT NULL AND NEW.capital_source IS NOT NULL)
    OR (NEW.capital_source IS DISTINCT FROM 'collected_principal' AND NEW.funding_request_id IS NOT NULL)
  THEN RAISE EXCEPTION 'investor payout voucher scope mismatch' USING ERRCODE='23514';END IF;
  IF v.currency IS DISTINCT FROM a.currency OR v.status IS DISTINCT FROM 'Pending'OR v.source_key IS DISTINCT FROM('investor:'||NEW.kind||':'||NEW.id::text)THEN RAISE EXCEPTION 'investor payout voucher source mismatch' USING ERRCODE='23514';END IF;
  IF a.company_id IS NOT NULL AND NEW.kind='capital_refund'AND NOT EXISTS(SELECT 1 FROM ab.investor_capital_links x WHERE x.tenant_id=NEW.tenant_id AND x.agreement_id=NEW.agreement_id AND x.operation_id=NEW.source_capital_operation_id)THEN RAISE EXCEPTION 'original investor capital source required' USING ERRCODE='23514';END IF;
  IF NEW.funding_request_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ab.investor_funding_requests f WHERE f.tenant_id=NEW.tenant_id AND f.id=NEW.funding_request_id AND f.agreement_id=NEW.agreement_id)THEN RAISE EXCEPTION 'investor financing source mismatch' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;
END$$;

CREATE OR REPLACE FUNCTION ab.investor_binding_budget()RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$DECLARE root uuid;received numeric;released numeric;spent numeric;withdrawn numeric;reserved numeric;BEGIN
 SELECT f.agreement_id INTO root FROM ab.investor_funding_requests f WHERE f.id=NEW.funding_id AND f.tenant_id=NEW.tenant_id;
 PERFORM 1 FROM ab.investor_agreements WHERE id=root AND tenant_id=NEW.tenant_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM ab.investor_funding_requests f WHERE f.id=NEW.funding_id AND f.direct_cash) THEN RETURN NEW; END IF;
 SELECT coalesce(sum(o.amount),0)INTO received FROM ab.investor_capital_links l JOIN ab.finance_operations o ON o.id=l.operation_id AND o.tenant_id=l.tenant_id WHERE l.agreement_id=root AND l.tenant_id=NEW.tenant_id AND o.status='Approved'AND o.kind='receipt';
 SELECT coalesce(sum(x.amount),0)INTO released FROM ab.investor_principal_releases x JOIN ab.investor_funding_requests f ON f.id=x.funding_id AND f.tenant_id=x.tenant_id WHERE f.agreement_id=root AND x.tenant_id=NEW.tenant_id AND NOT EXISTS(SELECT 1 FROM ab.investor_principal_release_reversals rev WHERE rev.release_id=x.id AND rev.tenant_id=x.tenant_id);
 SELECT received+coalesce(sum(v.amount),0) INTO received FROM ab.vehicle_funds v JOIN ab.investor_funding_requests f ON f.request_id=v.request_id AND f.tenant_id=v.tenant_id WHERE f.agreement_id=root AND f.tenant_id=NEW.tenant_id AND f.direct_cash;
 SELECT coalesce(sum(v.amount),0)INTO spent FROM ab.vehicle_funds v JOIN ab.investor_funding_requests f ON f.request_id=v.request_id AND f.tenant_id=v.tenant_id WHERE f.agreement_id=root AND f.tenant_id=NEW.tenant_id;
 SELECT coalesce(sum(v.amount),0)INTO withdrawn FROM ab.investor_payouts p JOIN ab.finance_vouchers v ON v.id=p.voucher_id AND v.tenant_id=p.tenant_id WHERE p.agreement_id=root AND p.tenant_id=NEW.tenant_id AND p.capital_source='unused'AND v.status<>'Cancelled';
 SELECT coalesce(sum(f.amount),0)INTO reserved FROM ab.investor_funding_requests f WHERE f.agreement_id=root AND f.tenant_id=NEW.tenant_id AND NOT f.direct_cash AND f.state IN('Requested','Accepted')AND f.financing_state<>'Terminated'AND NOT EXISTS(SELECT 1 FROM ab.vehicle_funds v WHERE v.request_id=f.request_id AND v.tenant_id=f.tenant_id);
 IF received+released-spent-withdrawn-reserved<0 THEN RAISE EXCEPTION 'investor available capital exceeded' USING ERRCODE='23514';END IF;RETURN NEW;
END$$;
