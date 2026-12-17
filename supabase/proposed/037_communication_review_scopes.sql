BEGIN;
-- Discover approved internal review scopes only. The job still runs inside tenant RLS.
CREATE FUNCTION ab.communication_review_scopes() RETURNS TABLE(tenant_id uuid,actor_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ab AS $$
 SELECT w.tenant_id,u.id FROM ab.wa_settings w JOIN ab.users u
 ON u.tenant_id=w.tenant_id AND u.id::text=w.config->>'reviewActor'
 WHERE u.status='Active' AND u.role_id='owner'
$$;
REVOKE ALL ON FUNCTION ab.communication_review_scopes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ab.communication_review_scopes() TO ab_runtime;
COMMIT;
