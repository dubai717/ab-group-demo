-- 041 after 040. Existing releases and journals remain unchanged.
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
 ) THEN RAISE EXCEPTION 'posted principal settlement required' USING ERRCODE='23514'; END IF;
 IF NEW.effective_on<>(timezone('Asia/Dubai',now()))::date OR released+reserved+NEW.amount>least(funded,collected)OR NOT EXISTS(SELECT 1 FROM ab.document_versions d JOIN ab.documents doc ON doc.id=d.document_id WHERE d.id=NEW.document_version_id AND d.tenant_id=NEW.tenant_id AND d.scan_status='clean'AND doc.company_id=(SELECT coalesce(a.company_id,r.company_id) FROM ab.investor_agreements a
 JOIN ab.investor_funding_requests f ON f.agreement_id=a.id AND f.tenant_id=a.tenant_id
 JOIN ab.vehicle_requests r ON r.id=f.request_id AND r.tenant_id=a.tenant_id
 WHERE a.id=root AND f.id=NEW.funding_id AND a.tenant_id=NEW.tenant_id))THEN RAISE EXCEPTION 'collected principal source required' USING ERRCODE='23514';END IF;RETURN NEW;
END$$;
