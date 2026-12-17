BEGIN;
CREATE TABLE ab.wa_jobs(
 tenant_id uuid NOT NULL REFERENCES ab.organizations, job_key text NOT NULL,
 direction text NOT NULL CHECK(direction IN ('in','out')), payload_cipher text,
 state text NOT NULL DEFAULT 'ready' CHECK(state IN ('ready','working','dispatching','uncertain','done','dead')),
 attempts int NOT NULL DEFAULT 0, available_at timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,direction,job_key)
);
CREATE INDEX wa_ready ON ab.wa_jobs(tenant_id,available_at) WHERE state='ready';
CREATE TABLE ab.wa_media(
 tenant_id uuid NOT NULL, message_id uuid NOT NULL, payload_cipher text NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '30 days',
 PRIMARY KEY(tenant_id,message_id),
 FOREIGN KEY(tenant_id,message_id) REFERENCES ab.wa_delivery(tenant_id,message_id)
);
DO $$DECLARE tbl text; BEGIN
 FOREACH tbl IN ARRAY ARRAY['wa_jobs','wa_media'] LOOP
 EXECUTE format('ALTER TABLE ab.%I ENABLE ROW LEVEL SECURITY',tbl);
 EXECUTE format('CREATE POLICY tenant_scope ON ab.%I USING(tenant_id=ab.tenant()) WITH CHECK(tenant_id=ab.tenant())',tbl);
 EXECUTE format('CREATE POLICY personnel_active_actor ON ab.%I AS RESTRICTIVE TO ab_runtime USING(ab.hr_actor_allowed()) WITH CHECK(ab.hr_actor_allowed())',tbl);
 EXECUTE format('GRANT SELECT,INSERT,DELETE ON ab.%I TO ab_runtime',tbl);
 END LOOP;
END $$;
GRANT UPDATE(state,attempts,available_at,payload_cipher) ON ab.wa_jobs TO ab_runtime;
COMMIT;
