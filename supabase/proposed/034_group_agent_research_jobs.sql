BEGIN;
CREATE OR REPLACE FUNCTION ab.group_agent_research_scopes()
RETURNS TABLE(tenant_id uuid,directive_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ab AS $$
 SELECT s.tenant_id,substring(s.key from 23)::uuid
 FROM ab.settings s
 WHERE s.key ~ '^group-agent-directive:[0-9a-f-]{36}$'
 AND (s.value->>'researchQueue'='queued' OR (
  s.value->>'researchQueue'='running' AND (s.value->>'researchLeaseUntil')::bigint <= extract(epoch from now())*1000))
 ORDER BY s.value->>'updatedAt',s.tenant_id,s.key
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
  AND ((action IN ('group_agent_preview_failed','group_agent_preview_completed') AND actor_id::text IN ('d01a0000-0000-4000-8000-000000000001','d01a0000-0000-4000-8000-000000000004','d01a0000-0000-4000-8000-000000000002','d01a0000-0000-4000-8000-000000000003')) OR (actor_id='d01a0000-0000-4000-8000-000000000001' AND action IN ('group_agent_research_manager_reviewed','group_agent_executive_planned','group_agent_manual_task_changed'))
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
 AND s.value->>'nextOn'<=(timezone('Asia/Dubai',now())::date)::text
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
COMMIT;
