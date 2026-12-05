-- The purge door of the frozen statements opens for the demonstration's
-- company only, whatever a session names: the database itself keeps the
-- door narrow, not only the code that sets `chantia.purge_org`.
CREATE OR REPLACE FUNCTION "public"."purging_organization"(org UUID) RETURNS BOOLEAN AS $$
    SELECT org = '0de00000-0000-4000-8000-000000000001'::UUID
       AND org = NULLIF(current_setting('chantia.purge_org', true), '')::UUID;
$$ LANGUAGE sql STABLE;
