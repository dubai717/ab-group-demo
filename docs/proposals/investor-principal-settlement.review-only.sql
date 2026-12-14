-- 041 after 040. Existing releases and journals remain unchanged.
CREATE TABLE ab.investor_custody (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL,
 investor_id uuid NOT NULL, agreement_id uuid NOT NULL, version_id uuid NOT NULL,
 fund_id uuid NOT NULL REFERENCES ab.finance_funds(id), holder_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('receipt','refund','funding','release')),
 journal_id uuid UNIQUE REFERENCES ab.finance_journals(id),
 operation_id uuid UNIQUE REFERENCES ab.finance_operations(id),
 CHECK((kind='funding')=(journal_id IS NOT NULL)),
 CHECK((kind='release')=(operation_id IS NOT NULL)),
 amount numeric(21,3) NOT NULL CHECK(amount>0), currency text NOT NULL,
 effective_on date NOT NULL, reference_hash text NOT NULL, payload_cipher text NOT NULL,
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,investor_id,reference_hash),
 FOREIGN KEY(tenant_id,investor_id) REFERENCES ab.investor_profiles(tenant_id,id),
 FOREIGN KEY(tenant_id,agreement_id) REFERENCES ab.investor_agreements(tenant_id,id),
 FOREIGN KEY(tenant_id,version_id) REFERENCES ab.investor_agreement_versions(tenant_id,id)
);
CREATE INDEX investor_custody_by_agreement ON ab.investor_custody(tenant_id,agreement_id);
ALTER TABLE ab.investor_custody ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT ON ab.investor_custody TO ab_runtime;
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON ab.investor_custody
 FOR EACH ROW EXECUTE FUNCTION ab.vehicle_immutable();
CREATE POLICY tenant_actor ON ab.investor_custody AS RESTRICTIVE TO ab_runtime
 USING(tenant_id=ab.tenant() AND ab.hr_actor_allowed());
CREATE POLICY scoped_read ON ab.investor_custody FOR SELECT
 USING(ab.investor_agreement_access(agreement_id,false));
CREATE POLICY owner_create ON ab.investor_custody FOR INSERT
 WITH CHECK(ab.investor_registry_owner() AND created_by=nullif(current_setting('ab.actor',true),'')::uuid);


CREATE FUNCTION ab.check_investor_custody() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$
BEGIN
 PERFORM 1 FROM ab.finance_funds f JOIN ab.settings st ON st.tenant_id=f.tenant_id
 WHERE f.id=NEW.fund_id AND f.tenant_id=NEW.tenant_id AND f.active AND f.kind='cash'
 AND f.holder_id=NEW.holder_id AND f.currency=NEW.currency AND st.key='ledger:central-cash-fund'
 AND st.value->>'fundId'=f.id::text FOR UPDATE OF f;
 IF NOT FOUND OR NEW.effective_on>timezone('Asia/Dubai',now())::date THEN
  RAISE EXCEPTION 'Invalid custody fund or date' USING ERRCODE='23514';
 END IF;
 PERFORM 1 FROM ab.investor_agreements a JOIN ab.investor_agreement_series s ON s.agreement_id=a.id
 JOIN ab.investor_agreement_versions v ON v.series_id=s.id AND v.id=NEW.version_id
 WHERE a.id=NEW.agreement_id AND a.tenant_id=NEW.tenant_id AND a.company_id IS NULL
 AND a.investor_id=NEW.investor_id AND a.currency=NEW.currency AND (a.state='Active' OR NEW.kind='release') FOR UPDATE OF a;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invalid custody agreement' USING ERRCODE='23514'; END IF;
 IF NEW.kind IN ('refund','funding') AND NEW.amount>(
  SELECT coalesce(sum(CASE WHEN kind IN ('funding','refund') THEN -amount
   WHEN effective_on<=NEW.effective_on THEN amount ELSE 0 END),0)
  FROM ab.investor_custody WHERE tenant_id=NEW.tenant_id AND fund_id=NEW.fund_id AND agreement_id=NEW.agreement_id
 ) THEN RAISE EXCEPTION 'Insufficient custody' USING ERRCODE='23514'; END IF;
 IF NEW.kind='funding' AND NOT EXISTS(
  SELECT 1 FROM ab.finance_journals j JOIN ab.vehicle_requests r ON j.source_key='vehicle-cash-draft:'||r.id::text
  JOIN ab.finance_entries e ON e.journal_id=j.id JOIN ab.finance_chart ch ON ch.id=e.chart_id
  WHERE j.id=NEW.journal_id AND j.status='Posted' AND j.tenant_id=NEW.tenant_id AND j.company_id=r.company_id
  AND r.investor_agreement_version_id=NEW.version_id AND j.currency=NEW.currency AND j.effective_on=NEW.effective_on
  AND e.credit=NEW.amount AND ch.kind='liability' AND ch.code='IF-'||replace(NEW.investor_id::text,'-','')||'-'||NEW.currency
 ) THEN RAISE EXCEPTION 'Missing funding liability' USING ERRCODE='23514'; END IF;
 IF NEW.kind='release' AND NOT EXISTS(
  SELECT 1 FROM ab.finance_operations o JOIN ab.investor_funding_requests f ON f.id::text=o.integration_refs->>'fundingId'
  JOIN ab.vehicle_requests r ON r.id=f.request_id AND r.company_id=o.company_id
  WHERE o.id=NEW.operation_id AND o.tenant_id=NEW.tenant_id AND o.reference='principal-settlement:'||NEW.id::text
  AND o.status='Approved' AND o.kind='payment' AND o.amount=NEW.amount AND f.agreement_id=NEW.agreement_id
  AND o.currency=NEW.currency AND o.effective_on=NEW.effective_on AND r.investor_agreement_version_id=NEW.version_id
 ) THEN RAISE EXCEPTION 'Missing settlement operation' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END$$;
CREATE TRIGGER check_posting BEFORE INSERT ON ab.investor_custody
 FOR EACH ROW EXECUTE FUNCTION ab.check_investor_custody();

CREATE OR REPLACE FUNCTION ab.investor_binding_budget()RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$DECLARE root uuid;received numeric;released numeric;spent numeric;withdrawn numeric;reserved numeric;BEGIN
 SELECT f.agreement_id INTO root FROM ab.investor_funding_requests f WHERE f.id=NEW.funding_id AND f.tenant_id=NEW.tenant_id;
 PERFORM 1 FROM ab.investor_agreements WHERE id=root AND tenant_id=NEW.tenant_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM ab.investor_funding_requests f WHERE f.id=NEW.funding_id AND f.direct_cash) THEN RETURN NEW; END IF;
 SELECT coalesce(sum(o.amount),0)INTO received FROM ab.investor_capital_links l JOIN ab.finance_operations o ON o.id=l.operation_id AND o.tenant_id=l.tenant_id WHERE l.agreement_id=root AND l.tenant_id=NEW.tenant_id AND o.status='Approved'AND o.kind='receipt';
 SELECT received+coalesce(sum(amount),0) INTO received FROM ab.investor_cash_receipts WHERE agreement_id=root AND tenant_id=NEW.tenant_id;
 SELECT received+coalesce(sum(CASE WHEN kind='receipt' THEN amount ELSE -amount END),0) INTO received
 FROM ab.investor_custody WHERE tenant_id=NEW.tenant_id AND agreement_id=root AND kind IN ('receipt','refund');
 SELECT coalesce(sum(x.amount),0)INTO released FROM ab.investor_principal_releases x JOIN ab.investor_funding_requests f ON f.id=x.funding_id AND f.tenant_id=x.tenant_id WHERE f.agreement_id=root AND x.tenant_id=NEW.tenant_id AND NOT EXISTS(SELECT 1 FROM ab.investor_principal_release_reversals rev WHERE rev.release_id=x.id AND rev.tenant_id=x.tenant_id);
 SELECT received+coalesce(sum(v.amount),0) INTO received FROM ab.vehicle_funds v JOIN ab.investor_funding_requests f ON f.request_id=v.request_id AND f.tenant_id=v.tenant_id WHERE f.agreement_id=root AND f.tenant_id=NEW.tenant_id AND f.direct_cash;
 SELECT coalesce(sum(v.amount),0)INTO spent FROM ab.vehicle_funds v JOIN ab.investor_funding_requests f ON f.request_id=v.request_id AND f.tenant_id=v.tenant_id WHERE f.agreement_id=root AND f.tenant_id=NEW.tenant_id;
 SELECT coalesce(sum(v.amount),0)INTO withdrawn FROM ab.investor_payouts p JOIN ab.finance_vouchers v ON v.id=p.voucher_id AND v.tenant_id=p.tenant_id WHERE p.agreement_id=root AND p.tenant_id=NEW.tenant_id AND p.capital_source='unused'AND v.status<>'Cancelled';
 SELECT withdrawn+coalesce(sum(amount),0) INTO withdrawn FROM ab.investor_cash_refunds WHERE tenant_id=NEW.tenant_id AND agreement_id=root;
 SELECT coalesce(sum(f.amount),0)INTO reserved FROM ab.investor_funding_requests f WHERE f.agreement_id=root AND f.tenant_id=NEW.tenant_id AND NOT f.direct_cash AND f.state IN('Requested','Accepted')AND f.financing_state<>'Terminated'AND NOT EXISTS(SELECT 1 FROM ab.vehicle_funds v WHERE v.request_id=f.request_id AND v.tenant_id=f.tenant_id);
 IF received+released-spent-withdrawn-reserved<0 THEN RAISE EXCEPTION 'investor available capital exceeded' USING ERRCODE='23514';END IF;RETURN NEW;
END$$;

CREATE OR REPLACE FUNCTION ab.investor_principal_release_guard()RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$DECLARE funded numeric;collected numeric;released numeric;reserved numeric;root uuid;BEGIN
 SELECT f.amount,f.agreement_id INTO funded,root FROM ab.investor_funding_requests f WHERE f.id=NEW.funding_id AND f.tenant_id=NEW.tenant_id;
 PERFORM 1 FROM ab.investor_agreements WHERE id=root AND tenant_id=NEW.tenant_id FOR UPDATE;
 SELECT coalesce(sum(ab.financial_allocation_total(i.id)),0)INTO collected FROM ab.vehicle_invoices i JOIN ab.vehicles v ON v.id=i.vehicle_id AND v.tenant_id=i.tenant_id JOIN ab.investor_funding_requests f ON f.request_id=v.request_id AND f.tenant_id=v.tenant_id WHERE f.id=NEW.funding_id AND f.tenant_id=NEW.tenant_id AND i.kind='finance';
 SELECT coalesce(sum(amount),0)INTO released FROM ab.investor_principal_releases rel WHERE funding_id=NEW.funding_id AND tenant_id=NEW.tenant_id AND NOT EXISTS(SELECT 1 FROM ab.investor_principal_release_reversals rev WHERE rev.release_id=rel.id AND rev.tenant_id=rel.tenant_id);
 SELECT coalesce(sum(v.amount),0)INTO reserved FROM ab.investor_payouts p JOIN ab.finance_vouchers v ON v.id=p.voucher_id AND v.tenant_id=p.tenant_id WHERE p.funding_request_id=NEW.funding_id AND p.kind='capital_refund' AND p.tenant_id=NEW.tenant_id AND v.status<>'Cancelled';
 IF EXISTS(SELECT 1 FROM ab.investor_agreements WHERE id=root AND company_id IS NULL) AND NOT EXISTS(
  SELECT 1 FROM ab.finance_journals j JOIN ab.finance_operations o ON o.tenant_id=j.tenant_id AND o.reference=j.source_key
  JOIN ab.investor_funding_requests f ON f.id=NEW.funding_id AND f.tenant_id=o.tenant_id
  JOIN ab.vehicle_requests r ON r.id=f.request_id AND r.tenant_id=f.tenant_id
  JOIN ab.settings st ON st.tenant_id=j.tenant_id AND st.key='ledger:central-cash-fund'
  JOIN ab.finance_funds fund ON fund.id::text=st.value->>'fundId' AND fund.company_id=j.company_id AND fund.tenant_id=j.tenant_id
  JOIN ab.finance_entries e ON e.journal_id=j.id AND e.chart_id=fund.chart_id AND e.debit=NEW.amount
  WHERE j.tenant_id=NEW.tenant_id AND j.source_key='principal-settlement:'||NEW.id::text AND j.status='Posted'
   AND o.company_id=r.company_id AND o.status='Approved' AND o.kind='payment' AND o.amount=NEW.amount
   AND o.currency=j.currency AND o.effective_on=NEW.effective_on AND j.effective_on=NEW.effective_on
   AND o.created_by=NEW.created_by AND j.created_by=NEW.created_by
   AND o.integration_refs->>'fundingId'=NEW.funding_id::text AND o.integration_refs->>'principalReleaseId'=NEW.id::text
   AND EXISTS(SELECT 1 FROM ab.finance_entries de JOIN ab.finance_chart ch ON ch.id=de.chart_id
    WHERE de.operation_id=o.id AND de.company_id=r.company_id AND de.debit=NEW.amount AND ch.kind='liability')
 ) AND NOT EXISTS(
  SELECT 1 FROM ab.investor_custody h JOIN ab.finance_operations o ON o.id=h.operation_id
  JOIN ab.investor_funding_requests f ON f.id=NEW.funding_id AND f.agreement_id=h.agreement_id
  JOIN ab.vehicle_requests r ON r.id=f.request_id AND r.company_id=o.company_id
  JOIN ab.finance_entries e ON e.operation_id=o.id JOIN ab.finance_chart ch ON ch.id=e.chart_id
  WHERE h.id=NEW.id AND h.kind='release' AND h.tenant_id=NEW.tenant_id AND h.amount=NEW.amount
  AND h.created_by=NEW.created_by AND h.effective_on=NEW.effective_on AND o.status='Approved'
  AND o.integration_refs->>'fundingId'=f.id::text AND o.integration_refs->>'principalReleaseId'=NEW.id::text
  AND e.debit=NEW.amount AND ch.kind='liability' AND ch.code='IF-'||replace(h.investor_id::text,'-','')||'-'||h.currency
 ) THEN RAISE EXCEPTION 'posted principal settlement required' USING ERRCODE='23514'; END IF;
 IF NEW.effective_on<>(timezone('Asia/Dubai',now()))::date OR released+reserved+NEW.amount>least(funded,collected)OR NOT EXISTS(SELECT 1 FROM ab.document_versions d JOIN ab.documents doc ON doc.id=d.document_id WHERE d.id=NEW.document_version_id AND d.tenant_id=NEW.tenant_id AND d.scan_status='clean'AND doc.company_id=(SELECT coalesce(a.company_id,r.company_id) FROM ab.investor_agreements a
 JOIN ab.investor_funding_requests f ON f.agreement_id=a.id AND f.tenant_id=a.tenant_id
 JOIN ab.vehicle_requests r ON r.id=f.request_id AND r.tenant_id=a.tenant_id
 WHERE a.id=root AND f.id=NEW.funding_id AND a.tenant_id=NEW.tenant_id))THEN RAISE EXCEPTION 'collected principal source required' USING ERRCODE='23514';END IF;RETURN NEW;
END$$;
