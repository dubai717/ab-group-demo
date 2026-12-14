-- Proposed 040 after 039. No changes to existing receipts or journal rows.
CREATE TABLE ab.investor_cash_refunds (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, company_id uuid NOT NULL,
 investor_id uuid NOT NULL, agreement_id uuid NOT NULL, version_id uuid NOT NULL,
 fund_id uuid NOT NULL REFERENCES ab.finance_funds(id), holder_id uuid NOT NULL,
 journal_id uuid NOT NULL UNIQUE REFERENCES ab.finance_journals(id),
 amount numeric(21,3) NOT NULL CHECK(amount>0), currency text NOT NULL,
 returned_on date NOT NULL, reference_hash text NOT NULL, payload_cipher text NOT NULL,
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,investor_id,reference_hash),
 FOREIGN KEY(tenant_id,investor_id) REFERENCES ab.investor_profiles(tenant_id,id),
 FOREIGN KEY(tenant_id,agreement_id) REFERENCES ab.investor_agreements(tenant_id,id),
 FOREIGN KEY(tenant_id,version_id) REFERENCES ab.investor_agreement_versions(tenant_id,id)
);
CREATE INDEX investor_cash_refunds_by_agreement ON ab.investor_cash_refunds(tenant_id,agreement_id);
ALTER TABLE ab.investor_cash_refunds ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT ON ab.investor_cash_refunds TO ab_runtime;
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON ab.investor_cash_refunds
 FOR EACH ROW EXECUTE FUNCTION ab.vehicle_immutable();
CREATE POLICY tenant_actor ON ab.investor_cash_refunds AS RESTRICTIVE TO ab_runtime
 USING(tenant_id=ab.tenant() AND ab.hr_actor_allowed());
CREATE POLICY scoped_read ON ab.investor_cash_refunds FOR SELECT
 USING(ab.investor_agreement_access(agreement_id,false));
CREATE POLICY owner_create ON ab.investor_cash_refunds FOR INSERT
 WITH CHECK(ab.investor_registry_owner() AND created_by=nullif(current_setting('ab.actor',true),'')::uuid);

CREATE FUNCTION ab.check_investor_refund() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$
BEGIN
 PERFORM 1 FROM ab.investor_agreements WHERE id=NEW.agreement_id AND tenant_id=NEW.tenant_id FOR UPDATE;
 IF NEW.amount + (SELECT coalesce(sum(amount),0) FROM ab.investor_cash_refunds
     WHERE tenant_id=NEW.tenant_id AND agreement_id=NEW.agreement_id AND company_id=NEW.company_id)
    > (SELECT coalesce(sum(amount),0) FROM ab.investor_cash_receipts
     WHERE tenant_id=NEW.tenant_id AND agreement_id=NEW.agreement_id AND company_id=NEW.company_id
       AND received_on<=NEW.returned_on) THEN
  RAISE EXCEPTION 'Returned amount exceeds cash deposits' USING ERRCODE='23514';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM ab.settings WHERE tenant_id=NEW.tenant_id AND key='ledger:central-cash-fund'
  AND value->>'fundId'=NEW.fund_id::text) THEN RAISE EXCEPTION 'Not group fund' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS (
  SELECT 1 FROM ab.finance_journals j
  JOIN ab.finance_funds f ON f.company_id=j.company_id AND f.tenant_id=j.tenant_id
  JOIN ab.finance_entries dr ON dr.journal_id=j.id AND dr.debit=NEW.amount
  JOIN ab.finance_entries cr ON cr.journal_id=j.id AND cr.chart_id=f.chart_id
  JOIN ab.finance_chart ch ON ch.id=dr.chart_id AND ch.kind='liability'
  JOIN ab.investor_agreements a ON a.tenant_id=j.tenant_id AND a.id=NEW.agreement_id
  JOIN ab.investor_agreement_series s ON s.agreement_id=a.id
  JOIN ab.investor_agreement_versions v ON v.series_id=s.id AND v.id=NEW.version_id
  WHERE j.id=NEW.journal_id AND j.tenant_id=NEW.tenant_id AND j.company_id=NEW.company_id
   AND j.created_by=NEW.created_by AND j.status='Posted' AND j.effective_on=NEW.returned_on
   AND j.source_key='investor-cash-refund:'||NEW.id::text AND j.currency=NEW.currency
   AND f.id=NEW.fund_id AND f.active AND f.kind='cash' AND f.holder_id=NEW.holder_id
   AND f.currency=j.currency AND cr.credit=NEW.amount AND a.currency=j.currency
   AND a.investor_id=NEW.investor_id AND a.state='Active' AND a.company_id IS NULL
   AND ch.code='INV-'||replace(NEW.investor_id::text,'-','')||'-'||NEW.currency
   AND (SELECT count(*) FROM ab.finance_entries WHERE journal_id=j.id)=2
 ) THEN RAISE EXCEPTION 'Invalid investor refund' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END$$;
CREATE TRIGGER check_posting BEFORE INSERT ON ab.investor_cash_refunds
 FOR EACH ROW EXECUTE FUNCTION ab.check_investor_refund();

-- Extend the existing serialized reservation check with posted cash deposits.
CREATE OR REPLACE FUNCTION ab.investor_binding_budget()RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$DECLARE root uuid;received numeric;released numeric;spent numeric;withdrawn numeric;reserved numeric;BEGIN
 SELECT f.agreement_id INTO root FROM ab.investor_funding_requests f WHERE f.id=NEW.funding_id AND f.tenant_id=NEW.tenant_id;
 PERFORM 1 FROM ab.investor_agreements WHERE id=root AND tenant_id=NEW.tenant_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM ab.investor_funding_requests f WHERE f.id=NEW.funding_id AND f.direct_cash) THEN RETURN NEW; END IF;
 SELECT coalesce(sum(o.amount),0)INTO received FROM ab.investor_capital_links l JOIN ab.finance_operations o ON o.id=l.operation_id AND o.tenant_id=l.tenant_id WHERE l.agreement_id=root AND l.tenant_id=NEW.tenant_id AND o.status='Approved'AND o.kind='receipt';
 SELECT received+coalesce(sum(amount),0) INTO received FROM ab.investor_cash_receipts WHERE agreement_id=root AND tenant_id=NEW.tenant_id;
 SELECT coalesce(sum(x.amount),0)INTO released FROM ab.investor_principal_releases x JOIN ab.investor_funding_requests f ON f.id=x.funding_id AND f.tenant_id=x.tenant_id WHERE f.agreement_id=root AND x.tenant_id=NEW.tenant_id AND NOT EXISTS(SELECT 1 FROM ab.investor_principal_release_reversals rev WHERE rev.release_id=x.id AND rev.tenant_id=x.tenant_id);
 SELECT received+coalesce(sum(v.amount),0) INTO received FROM ab.vehicle_funds v JOIN ab.investor_funding_requests f ON f.request_id=v.request_id AND f.tenant_id=v.tenant_id WHERE f.agreement_id=root AND f.tenant_id=NEW.tenant_id AND f.direct_cash;
 SELECT coalesce(sum(v.amount),0)INTO spent FROM ab.vehicle_funds v JOIN ab.investor_funding_requests f ON f.request_id=v.request_id AND f.tenant_id=v.tenant_id WHERE f.agreement_id=root AND f.tenant_id=NEW.tenant_id;
 SELECT coalesce(sum(v.amount),0)INTO withdrawn FROM ab.investor_payouts p JOIN ab.finance_vouchers v ON v.id=p.voucher_id AND v.tenant_id=p.tenant_id WHERE p.agreement_id=root AND p.tenant_id=NEW.tenant_id AND p.capital_source='unused'AND v.status<>'Cancelled';
 SELECT withdrawn+coalesce(sum(amount),0) INTO withdrawn FROM ab.investor_cash_refunds WHERE tenant_id=NEW.tenant_id AND agreement_id=root;
 SELECT coalesce(sum(f.amount),0)INTO reserved FROM ab.investor_funding_requests f WHERE f.agreement_id=root AND f.tenant_id=NEW.tenant_id AND NOT f.direct_cash AND f.state IN('Requested','Accepted')AND f.financing_state<>'Terminated'AND NOT EXISTS(SELECT 1 FROM ab.vehicle_funds v WHERE v.request_id=f.request_id AND v.tenant_id=f.tenant_id);
 IF received+released-spent-withdrawn-reserved<0 THEN RAISE EXCEPTION 'investor available capital exceeded' USING ERRCODE='23514';END IF;RETURN NEW;
END$$;
