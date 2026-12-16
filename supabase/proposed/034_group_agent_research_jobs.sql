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
  current_setting('ab.actor',true) IN ('d01a0000-0000-4000-8000-000000000001','d01a0000-0000-4000-8000-000000000004')
  AND (key LIKE 'group-agent-policy:%' OR key LIKE 'group-agent-usage:%' OR key LIKE 'group-agent-research-schedule:%' OR value ? 'researchQueue' AND key LIKE 'group-agent-directive:%')))
 WITH CHECK (ab.hr_actor_allowed() OR (
  current_setting('ab.actor',true) IN ('d01a0000-0000-4000-8000-000000000001','d01a0000-0000-4000-8000-000000000004')
  AND (key LIKE 'group-agent-usage:%' OR key LIKE 'group-agent-research-schedule:%' OR value ? 'researchQueue' AND key LIKE 'group-agent-directive:%')));
ALTER POLICY personnel_active_actor ON ab.audit_events
 WITH CHECK (ab.hr_actor_allowed() OR (
  actor_id::text=current_setting('ab.actor',true) AND actor_type='service'
  AND entity_type='group_agent_directive'
  AND ((actor_id='d01a0000-0000-4000-8000-000000000001' AND action IN ('group_agent_research_manager_reviewed','group_agent_executive_planned'))
   OR (actor_id='d01a0000-0000-4000-8000-000000000004' AND action='group_agent_research_submitted'))));
CREATE OR REPLACE FUNCTION ab.group_agent_research_scope_active(owner_id uuid,company_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ab AS $$
 SELECT current_setting('ab.actor',true) IN ('d01a0000-0000-4000-8000-000000000001','d01a0000-0000-4000-8000-000000000004')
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
COMMIT;
