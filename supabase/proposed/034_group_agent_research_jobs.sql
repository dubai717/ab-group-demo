BEGIN;
CREATE OR REPLACE FUNCTION ab.group_agent_research_scopes()
RETURNS TABLE(tenant_id uuid,directive_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ab AS $$
 SELECT s.tenant_id,substring(s.key from 23)::uuid
 FROM ab.settings s
 WHERE s.key ~ '^group-agent-directive:[0-9a-f-]{36}$'
 AND (s.value->>'researchQueue' IN ('queued','waiting-employee') OR (
  s.value->>'researchQueue'='running' AND (s.value->>'researchLeaseUntil')::bigint <= extract(epoch from now())*1000))
 ORDER BY (s.value->>'researchQueue'='waiting-employee'),s.value->>'updatedAt',s.tenant_id,s.key
 LIMIT 50
$$;
REVOKE ALL ON FUNCTION ab.group_agent_research_scopes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ab.group_agent_research_scopes() TO ab_runtime;
-- Agent principals may access only research settings and research audit records.
ALTER POLICY personnel_active_actor ON ab.settings
 USING (ab.hr_actor_allowed() OR (
  current_setting('ab.actor',true) IN ('d01a0000-0000-4000-8000-000000000001','d01a0000-0000-4000-8000-000000000004','d01a0000-0000-4000-8000-000000000002','d01a0000-0000-4000-8000-000000000003')
  AND (key LIKE 'group-agent-policy:%' OR key LIKE 'group-agent-usage:%' OR key LIKE 'group-agent-research-schedule:%' OR value ? 'researchQueue' AND key LIKE 'group-agent-directive:%')))
 WITH CHECK (ab.hr_actor_allowed() OR (
  current_setting('ab.actor',true) IN ('d01a0000-0000-4000-8000-000000000001','d01a0000-0000-4000-8000-000000000004','d01a0000-0000-4000-8000-000000000002','d01a0000-0000-4000-8000-000000000003')
  AND (key LIKE 'group-agent-usage:%' OR key LIKE 'group-agent-research-schedule:%' OR value ? 'researchQueue' AND key LIKE 'group-agent-directive:%')));
ALTER POLICY personnel_active_actor ON ab.audit_events
 WITH CHECK (ab.hr_actor_allowed() OR (
  actor_id::text=current_setting('ab.actor',true) AND actor_type='service'
  AND entity_type='group_agent_directive'
  AND ((action IN ('group_agent_service_executed','group_agent_preview_failed','group_agent_preview_completed') AND actor_id::text IN ('d01a0000-0000-4000-8000-000000000001','d01a0000-0000-4000-8000-000000000004','d01a0000-0000-4000-8000-000000000002','d01a0000-0000-4000-8000-000000000003')) OR (actor_id='d01a0000-0000-4000-8000-000000000001' AND action IN ('group_agent_research_manager_reviewed','group_agent_executive_planned','group_agent_manual_task_changed'))
   OR (actor_id='d01a0000-0000-4000-8000-000000000004' AND action='group_agent_research_submitted'))));
CREATE OR REPLACE FUNCTION ab.group_agent_research_scope_active(owner_id uuid,company_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ab AS $$
 SELECT current_setting('ab.actor',true) IN ('d01a0000-0000-4000-8000-000000000001','d01a0000-0000-4000-8000-000000000004','d01a0000-0000-4000-8000-000000000002','d01a0000-0000-4000-8000-000000000003')
 AND EXISTS(SELECT 1 FROM ab.users u JOIN ab.companies co ON co.tenant_id=u.tenant_id
  WHERE u.tenant_id=ab.tenant() AND u.id=$1 AND u.role_id='owner' AND u.status='Active'
  AND co.id=$2 AND co.data->>'status'='Active')
$$;
REVOKE ALL ON FUNCTION ab.group_agent_research_scope_active(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ab.group_agent_research_scope_active(uuid,uuid) TO ab_runtime;
CREATE OR REPLACE FUNCTION ab.group_agent_research_schedules()
RETURNS TABLE(tenant_id uuid,schedule_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ab AS $$
 SELECT s.tenant_id,s.key FROM ab.settings s
 WHERE s.key LIKE 'group-agent-research-schedule:%' AND s.value->>'enabled'='true'
 AND coalesce((s.value->>'nextAt')::timestamptz,(s.value->>'nextOn')::date::timestamp AT TIME ZONE 'Asia/Dubai')<=now()
 ORDER BY s.value->>'nextOn',s.tenant_id,s.key LIMIT 50
$$;
REVOKE ALL ON FUNCTION ab.group_agent_research_schedules() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ab.group_agent_research_schedules() TO ab_runtime;
-- Explicitly delegated correction of an open, manually created task.
CREATE OR REPLACE FUNCTION ab.group_agent_update_manual_task(
 directive_id uuid, owner_id uuid, company_id uuid, task_id uuid, expected_revision integer, assignee uuid, new_due date
) RETURNS TABLE(revision integer,employee_id uuid,due_on date)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ab AS $$
BEGIN
 IF current_setting('ab.actor',true) IS DISTINCT FROM 'd01a0000-0000-4000-8000-000000000001'
 OR NOT coalesce(ab.group_agent_research_scope_active($2,$3),false)
 OR NOT EXISTS(SELECT 1 FROM ab.settings s WHERE s.tenant_id=ab.tenant()
   AND s.key='group-agent-directive:'||$1 AND s.value->>'ownerId'=$2::text AND s.value->>'researchQueue'='queued')
 OR NOT EXISTS(SELECT 1 FROM ab.settings s WHERE s.tenant_id=ab.tenant() AND s.key='group-agent-policy:manager'
   AND s.value->>'enabled'='true' AND s.value->'companyIds' ? $3::text AND s.value->'actions' ? 'manage_manual_task')
 OR ($6 IS NULL AND $7 IS NULL)
 OR ($7 IS NOT NULL AND $7<timezone('Asia/Dubai',now())::date)
 THEN RETURN; END IF;
 IF $6 IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ab.hr_employees e
   JOIN ab.users u ON u.tenant_id=e.tenant_id AND u.id=e.user_id AND u.status='Active'
   WHERE e.tenant_id=ab.tenant() AND e.id=$6 AND e.company_id=$3 AND e.state IN ('Active','Notice')
   AND e.hired_on<=timezone('Asia/Dubai',now())::date)
 THEN RETURN; END IF;
 RETURN QUERY UPDATE ab.tasks t SET employee_id=coalesce($6,t.employee_id),due_on=coalesce($7,t.due_on),revision=t.revision+1
 WHERE t.tenant_id=ab.tenant() AND t.company_id=$3 AND t.id=$4 AND t.revision=$5
 AND t.source_type='manual' AND t.state IN ('Open','InProgress')
 RETURNING t.revision,t.employee_id,t.due_on;
END;
$$;
REVOKE ALL ON FUNCTION ab.group_agent_update_manual_task(uuid,uuid,uuid,uuid,integer,uuid,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ab.group_agent_update_manual_task(uuid,uuid,uuid,uuid,integer,uuid,date) TO ab_runtime;
-- Each operation is bound to the queued directive and a service-specific delegation.
CREATE OR REPLACE FUNCTION ab.group_agent_execute(
 directive_id uuid, owner_id uuid, company_id uuid, job_id uuid, agent_role text, action text,
 record_id uuid, assignee uuid, due_date date, encrypted_payload text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ab AS $$
DECLARE principal text; target_id uuid; task_no bigint; outcome jsonb;
BEGIN
 principal=CASE
  WHEN $5='manager' AND $6='create_manual_task' THEN 'd01a0000-0000-4000-8000-000000000001'
  WHEN $5='auditor' AND $6='audit_review' THEN 'd01a0000-0000-4000-8000-000000000002'
  WHEN $5='collector' AND $6 IN ('collection_followup','collection_report') THEN 'd01a0000-0000-4000-8000-000000000003'
  WHEN $5='marketer' AND $6='marketing_opportunity' THEN 'd01a0000-0000-4000-8000-000000000004'
 END;
 IF principal IS NULL OR current_setting('ab.actor',true) IS DISTINCT FROM principal
 OR NOT coalesce(ab.group_agent_research_scope_active($2,$3),false)
 OR NOT EXISTS(SELECT 1 FROM ab.settings s WHERE s.tenant_id=ab.tenant()
   AND s.key='group-agent-directive:'||$1 AND s.value->>'ownerId'=$2::text AND s.value->>'researchQueue'='queued')
 OR ($5<>'manager' AND NOT EXISTS(SELECT 1 FROM ab.settings s WHERE s.tenant_id=ab.tenant() AND s.key='group-agent-policy:manager'
   AND s.value->>'enabled'='true' AND s.value->'companyIds' ? $3::text AND s.value->'actions' ? 'plan_directive'))
 OR NOT EXISTS(SELECT 1 FROM ab.settings s WHERE s.tenant_id=ab.tenant() AND s.key='group-agent-policy:'||$5
   AND s.value->>'enabled'='true' AND s.value->'companyIds' ? $3::text AND s.value->'actions' ? $6)
 THEN RETURN NULL; END IF;
 IF $6='collection_report' THEN
  WITH balances AS (
   SELECT i.currency,i.due_on,greatest(i.amount-ab.financial_allocation_total(i.id)
    -coalesce((SELECT sum(a.amount) FROM ab.vehicle_invoice_adjustments a WHERE a.tenant_id=i.tenant_id AND a.invoice_id=i.id),0),0) AS balance
   FROM ab.vehicle_invoices i WHERE i.tenant_id=ab.tenant() AND i.company_id=$3
  ), totals AS (
   SELECT currency,sum(balance)::text AS outstanding,coalesce(sum(balance) FILTER(WHERE due_on<timezone('Asia/Dubai',now())::date),0)::text AS overdue
   FROM balances GROUP BY currency
  )
  SELECT jsonb_build_object('balances',coalesce(jsonb_agg(to_jsonb(totals)),'[]'::jsonb)) INTO outcome FROM totals;
  RETURN outcome;
 END IF;
 IF $6='audit_review' THEN
  WITH scoped AS (
   SELECT o.id,o.kind,o.effective_on,o.document_version_id,
    count(*) OVER (PARTITION BY o.kind,o.bank_account_id,o.currency,o.effective_on,o.amount,o.reference) AS matching,
    (SELECT coalesce(sum(e.debit-e.credit),0) FROM ab.finance_entries e
     WHERE e.tenant_id=o.tenant_id AND e.operation_id=o.id) AS difference
   FROM ab.finance_operations o WHERE o.tenant_id=ab.tenant() AND o.company_id=$3 AND o.status='Approved'
  ), issues AS (
   SELECT id,kind,document_version_id IS NULL AS "missingEvidence",matching>1 AS "possibleDuplicate",
    difference<>0 AS "ledgerDifference"
   FROM scoped WHERE document_version_id IS NULL OR matching>1 OR difference<>0
   ORDER BY effective_on DESC,id LIMIT 50
  )
  SELECT jsonb_build_object('findings',coalesce(jsonb_agg(to_jsonb(issues)),'[]'::jsonb)) INTO outcome FROM issues;
  IF $7 IS NOT NULL THEN
   WITH evidence AS (
    SELECT t.id,t.state,count(a.id)::int AS attempts,ab.financial_allocation_total(t.source_id)::text AS allocated
    FROM ab.tasks t LEFT JOIN ab.collection_attempts a ON a.task_id=t.id AND a.tenant_id=t.tenant_id AND a.company_id=t.company_id
    WHERE t.tenant_id=ab.tenant() AND t.company_id=$3 AND t.source_type='collection_invoice' AND t.source_id=$7
    GROUP BY t.id ORDER BY t.task_number DESC LIMIT 20
   ) SELECT outcome||jsonb_build_object('collectionEvidence',coalesce(jsonb_agg(to_jsonb(evidence)),'[]'::jsonb)) INTO outcome FROM evidence;
  END IF;
  RETURN outcome;
 END IF;
 IF $6='marketing_opportunity' THEN
  IF NOT EXISTS(SELECT 1 FROM ab.settings WHERE tenant_id=ab.tenant() AND key='marketing-enabled' AND value->>'enabled'='true')
   OR NOT EXISTS(SELECT 1 FROM ab.marketing_prospects p WHERE p.tenant_id=ab.tenant() AND p.company_id=$3 AND p.id=$7)
  THEN RETURN NULL; END IF;
  INSERT INTO ab.marketing_opportunities(id,tenant_id,company_id,prospect_id,stage,assigned_user_id,payload_cipher,created_by)
   VALUES($4,ab.tenant(),$3,$7,'new',$2,$10,$2);
  RETURN jsonb_build_object('recordId',$4);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM ab.hr_employees e JOIN ab.users u ON u.tenant_id=e.tenant_id AND u.id=e.user_id
   WHERE e.tenant_id=ab.tenant() AND e.id=$8 AND e.company_id=$3 AND e.state IN ('Active','Notice')
    AND u.status='Active' AND e.hired_on<=timezone('Asia/Dubai',now())::date)
 OR $9 IS NULL OR $9<timezone('Asia/Dubai',now())::date
 THEN RETURN NULL; END IF;
 IF $6='collection_followup' THEN
  IF NOT EXISTS(SELECT 1 FROM ab.vehicle_invoices i JOIN ab.customers cu ON cu.tenant_id=i.tenant_id AND cu.id=i.customer_id
    WHERE i.tenant_id=ab.tenant() AND i.company_id=$3 AND i.id=$7 AND cu.company_id=$3 AND cu.status='Active'
    AND i.amount>ab.financial_allocation_total(i.id)
     +coalesce((SELECT sum(a.amount) FROM ab.vehicle_invoice_adjustments a WHERE a.tenant_id=i.tenant_id AND a.invoice_id=i.id),0))
  THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('collection-task:'||$7,0));
  SELECT t.id INTO target_id FROM ab.tasks t WHERE t.tenant_id=ab.tenant() AND t.company_id=$3
   AND t.source_type='collection_invoice' AND t.source_id=$7 AND t.state NOT IN ('Completed','Closed') ORDER BY t.task_number DESC LIMIT 1;
  IF target_id IS NOT NULL THEN RETURN jsonb_build_object('recordId',target_id,'followupTaskId',target_id,'created',false); END IF;
 END IF;
 INSERT INTO ab.vehicle_numbers VALUES(ab.tenant(),'task',1) ON CONFLICT DO NOTHING;
 UPDATE ab.vehicle_numbers SET next_number=next_number+1 WHERE tenant_id=ab.tenant() AND kind='task'
  RETURNING next_number-1 INTO task_no;
 INSERT INTO ab.tasks(id,tenant_id,company_id,employee_id,original_employee_id,task_number,source_type,source_id,source_key,
  due_on,priority,payload_cipher,created_by)
 VALUES($4,ab.tenant(),$3,$8,$8,task_no,
  CASE WHEN $6='collection_followup' THEN 'collection_invoice' ELSE 'manual' END,$7,'group-agent:'||$4,$9,'normal',$10,$2);
 INSERT INTO ab.finance_notifications(id,tenant_id,company_id,user_id,action,event_key,entity_id)
 SELECT gen_random_uuid(),ab.tenant(),$3,e.user_id,'personnel:task_assigned','personnel:'||$3||':'||$4||':assigned',$4
 FROM ab.hr_employees e WHERE e.tenant_id=ab.tenant() AND e.id=$8
 ON CONFLICT(tenant_id,user_id,event_key) DO NOTHING;
 RETURN jsonb_build_object('recordId',$4,'created',true)||CASE WHEN $6='collection_followup'
  THEN jsonb_build_object('followupTaskId',$4) ELSE '{}'::jsonb END;
END;
$$;
REVOKE ALL ON FUNCTION ab.group_agent_execute(uuid,uuid,uuid,uuid,text,text,uuid,uuid,date,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ab.group_agent_execute(uuid,uuid,uuid,uuid,text,text,uuid,uuid,date,text) TO ab_runtime;
CREATE OR REPLACE FUNCTION ab.group_agent_followup_ready(owner_id uuid,company_id uuid,invoice_id uuid,task_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ab AS $$
 SELECT current_setting('ab.actor',true)='d01a0000-0000-4000-8000-000000000001'
 AND ab.group_agent_research_scope_active($1,$2)
 AND EXISTS(SELECT 1 FROM ab.tasks t WHERE t.tenant_id=ab.tenant() AND t.company_id=$2
  AND t.id=$4 AND t.source_id=$3 AND t.source_type='collection_invoice' AND t.state IN ('Completed','Closed'))
$$;
REVOKE ALL ON FUNCTION ab.group_agent_followup_ready(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ab.group_agent_followup_ready(uuid,uuid,uuid,uuid) TO ab_runtime;
COMMIT;
