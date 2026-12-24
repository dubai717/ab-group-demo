-- Reviewed training migration. The controller must explicitly admit this version.
BEGIN;
-- The training database already has an active cycle. Never run against the source.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM ab.settings WHERE key='training-cycle-v1' AND value->>'cycle' IS NOT NULL)
 THEN RAISE EXCEPTION 'training cycle required'; END IF;
END $$;

CREATE TABLE ab.initial_sources(
 tenant_id uuid NOT NULL, actor_id uuid NOT NULL, id uuid PRIMARY KEY,
 kind text NOT NULL CHECK(kind IN ('customers','vehicles','invoice','receipt','voucher','deposit')),
 state_cipher text NOT NULL, reserved bigint NOT NULL CHECK(reserved>0),
 current_source boolean NOT NULL DEFAULT true, UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES ab.users(tenant_id,id));
CREATE UNIQUE INDEX current_initial_source ON ab.initial_sources(tenant_id,kind) WHERE current_source;
ALTER TABLE ab.initial_sources ENABLE ROW LEVEL SECURITY;
CREATE POLICY initial_owner ON ab.initial_sources
 USING (tenant_id=ab.tenant() AND actor_id=nullif(current_setting('ab.actor',true),'')::uuid
 AND EXISTS(SELECT 1 FROM ab.users u WHERE u.id=actor_id AND u.tenant_id=ab.tenant() AND u.role_id='owner' AND u.status='Active'));
GRANT SELECT,INSERT,UPDATE(state_cipher,current_source) ON ab.initial_sources TO ab_runtime;

-- Allow incomplete historical identities only when there is a preserved source.
ALTER TABLE ab.customers ADD COLUMN initial_source_id uuid,
 ADD FOREIGN KEY(tenant_id,initial_source_id) REFERENCES ab.initial_sources(tenant_id,id),
 ALTER COLUMN company_id DROP NOT NULL, ALTER COLUMN type DROP NOT NULL, ALTER COLUMN status DROP NOT NULL,
 ADD CONSTRAINT required_native_customer_fields CHECK
 (initial_source_id IS NOT NULL OR (company_id IS NOT NULL AND type IS NOT NULL AND status IS NOT NULL));
ALTER TABLE ab.customer_events ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE ab.initial_sources ADD COLUMN next_byte bigint NOT NULL DEFAULT 0,
 ADD COLUMN imported_rows integer NOT NULL DEFAULT 0;
GRANT UPDATE(next_byte,imported_rows) ON ab.initial_sources TO ab_runtime;

-- Source documents are evidence only, never additional cash movements.
ALTER TABLE ab.initial_sources ADD COLUMN company_id uuid,
 ADD FOREIGN KEY(tenant_id,company_id) REFERENCES ab.companies(tenant_id,id);
GRANT UPDATE(company_id) ON ab.initial_sources TO ab_runtime;
CREATE TABLE ab.initial_documents(
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, company_id uuid NOT NULL, source_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('invoice','receipt','voucher','deposit')),
 reference_digest text NOT NULL, customer_id uuid, vehicle_id uuid,
 payload_cipher text NOT NULL, actor_id uuid NOT NULL,
 UNIQUE(tenant_id,company_id,kind,reference_digest),
 FOREIGN KEY(tenant_id,source_id) REFERENCES ab.initial_sources(tenant_id,id),
 FOREIGN KEY(tenant_id,company_id) REFERENCES ab.companies(tenant_id,id),
 FOREIGN KEY(tenant_id,customer_id) REFERENCES ab.customers(tenant_id,id),
 FOREIGN KEY(tenant_id,vehicle_id) REFERENCES ab.vehicles(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES ab.users(tenant_id,id));
ALTER TABLE ab.initial_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY historical_owner ON ab.initial_documents USING
 (tenant_id=ab.tenant() AND actor_id=nullif(current_setting('ab.actor',true),'')::uuid
 AND EXISTS(SELECT 1 FROM ab.users u WHERE u.id=actor_id AND u.tenant_id=ab.tenant() AND u.role_id='owner' AND u.status='Active'));
GRANT SELECT,INSERT ON ab.initial_documents TO ab_runtime;
COMMIT;
