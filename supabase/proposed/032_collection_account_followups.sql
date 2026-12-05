BEGIN;
CREATE OR REPLACE FUNCTION ab.collection_attempt_source_valid() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,ab AS $$
DECLARE
    i ab.vehicle_invoices;
    t ab.tasks;
BEGIN
    SELECT * INTO i FROM ab.vehicle_invoices WHERE id=NEW.invoice_id AND tenant_id=NEW.tenant_id;
    SELECT * INTO t FROM ab.tasks WHERE id=NEW.task_id AND tenant_id=NEW.tenant_id;
    IF i.company_id IS DISTINCT FROM NEW.company_id
        OR i.customer_id IS DISTINCT FROM NEW.customer_id
        OR i.vehicle_id IS DISTINCT FROM NEW.vehicle_id
        OR t.company_id IS DISTINCT FROM i.company_id
        OR NEW.created_by IS DISTINCT FROM nullif(current_setting('ab.actor',true),'')::uuid
        OR NOT coalesce(
            (t.source_type='collection_invoice' AND t.source_id=i.id)
            OR (t.source_type='collection_account' AND t.source_id=i.customer_id
                AND starts_with(t.source_key,'collection:account:'||i.company_id||':'||i.customer_id||':'||i.currency||':')),
            false)
    THEN
        RAISE EXCEPTION 'collection attempt source mismatch' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END
$$;
CREATE OR REPLACE FUNCTION ab.collection_account_followups_ready() RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$ SELECT true $$;
COMMIT;
