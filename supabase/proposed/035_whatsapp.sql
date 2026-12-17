BEGIN;
-- Depends on 019. Internal history remains immutable. External senders have no ERP identity.
ALTER TABLE ab.communication_messages DROP CONSTRAINT communication_messages_channel_check,
 ALTER COLUMN sender_id DROP NOT NULL,
 ADD CONSTRAINT communication_channel CHECK((channel='internal' AND sender_id IS NOT NULL) OR channel='whatsapp');
CREATE TABLE ab.wa_routes(
 tenant_id uuid NOT NULL,thread_id uuid NOT NULL,phone_digest text NOT NULL,phone_cipher text NOT NULL,
 assigned_to uuid,PRIMARY KEY(tenant_id,thread_id),
 FOREIGN KEY(tenant_id,thread_id) REFERENCES ab.communication_threads(tenant_id,id),
 FOREIGN KEY(tenant_id,assigned_to) REFERENCES ab.users(tenant_id,id)
);
CREATE INDEX wa_phone ON ab.wa_routes(tenant_id,phone_digest);
CREATE TABLE ab.wa_delivery(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,tenant_id uuid NOT NULL,message_id uuid NOT NULL,
 external_id text NOT NULL,origin text NOT NULL CHECK(origin IN ('customer','phone','erp','automation')),
 kind text NOT NULL CHECK(kind IN ('text','image','document','template')),
 status text NOT NULL CHECK(status IN ('sent','delivered','read','failed')),
 paid boolean NOT NULL DEFAULT false,category text NOT NULL DEFAULT 'service',
 estimated_aed numeric(14,6) CHECK(estimated_aed>=0),actual_aed numeric(14,6) CHECK(actual_aed>=0),
 UNIQUE(tenant_id,external_id), UNIQUE(tenant_id,message_id),
 FOREIGN KEY(tenant_id,message_id) REFERENCES ab.communication_messages(tenant_id,id)
);
-- Temporary encrypted holding area only until the owner disambiguates the contact.
CREATE TABLE ab.wa_pending(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL REFERENCES ab.organizations,
 phone_digest text NOT NULL,external_id text NOT NULL,payload_cipher text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,external_id)
);
CREATE TABLE ab.wa_links(
 tenant_id uuid NOT NULL,thread_id uuid NOT NULL,task_id uuid NOT NULL,
 PRIMARY KEY(tenant_id,thread_id,task_id),
 FOREIGN KEY(tenant_id,thread_id) REFERENCES ab.wa_routes(tenant_id,thread_id),
 FOREIGN KEY(tenant_id,task_id) REFERENCES ab.tasks(tenant_id,id)
);
CREATE TABLE ab.wa_settings(tenant_id uuid PRIMARY KEY REFERENCES ab.organizations,config jsonb NOT NULL);
CREATE TABLE ab.wa_devices(
 tenant_id uuid NOT NULL,user_id uuid NOT NULL,digest text NOT NULL,subscription_cipher text NOT NULL,
 PRIMARY KEY(tenant_id,digest),FOREIGN KEY(tenant_id,user_id) REFERENCES ab.users(tenant_id,id)
);
CREATE TABLE ab.wa_push(
 tenant_id uuid NOT NULL,notification_id uuid NOT NULL,device text NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sent','expired')),
 PRIMARY KEY(tenant_id,notification_id,device),
 FOREIGN KEY(tenant_id,notification_id) REFERENCES ab.finance_notifications(tenant_id,id)
);
DO $$DECLARE tbl text; BEGIN
 FOREACH tbl IN ARRAY ARRAY['wa_routes','wa_delivery','wa_links','wa_settings','wa_pending','wa_devices','wa_push'] LOOP
 EXECUTE format('ALTER TABLE ab.%I ENABLE ROW LEVEL SECURITY',tbl);
 EXECUTE format('CREATE POLICY tenant_scope ON ab.%I USING(tenant_id=ab.tenant()) WITH CHECK(tenant_id=ab.tenant())',tbl);
 EXECUTE format('CREATE POLICY personnel_active_actor ON ab.%I AS RESTRICTIVE TO ab_runtime USING(ab.hr_actor_allowed())WITH CHECK(ab.hr_actor_allowed())',tbl);
 EXECUTE format('GRANT SELECT,INSERT ON ab.%I TO ab_runtime',tbl);
 END LOOP;
END $$;
GRANT UPDATE(assigned_to) ON ab.wa_routes TO ab_runtime;
GRANT UPDATE(status,paid,category,actual_aed,estimated_aed,external_id) ON ab.wa_delivery TO ab_runtime;
GRANT UPDATE ON ab.wa_settings,ab.wa_devices TO ab_runtime;
GRANT UPDATE(state) ON ab.wa_push TO ab_runtime;
GRANT DELETE ON ab.wa_pending,ab.wa_devices TO ab_runtime;
CREATE VIEW ab.wa_threads WITH(security_invoker=true) AS
 SELECT t.id,t.tenant_id,t.company_id,t.source_id customer_id,r.assigned_to,r.phone_digest,r.phone_cipher
 FROM ab.communication_threads t JOIN ab.wa_routes r ON (r.tenant_id,r.thread_id)=(t.tenant_id,t.id) WHERE t.source_type='customer';
CREATE VIEW ab.wa_messages WITH(security_invoker=true) AS
 SELECT d.*,m.thread_id,m.sender_id,m.body_cipher payload_cipher,m.created_at FROM ab.communication_messages m
 JOIN ab.wa_delivery d ON (d.tenant_id,d.message_id)=(m.tenant_id,m.id) WHERE m.channel='whatsapp';
GRANT SELECT ON ab.wa_threads,ab.wa_messages TO ab_runtime;
COMMIT;
