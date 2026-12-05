-- An account's kind — staff or outside party — and an outside party's role
-- (4b: the engineer signs for the client) are set when the account is made
-- and never change: no route takes them, and the database refuses it too,
-- whatever writes. Changing either means deleting the account and inviting
-- the person again. A write that carries the same values passes: only a
-- change is refused.
CREATE FUNCTION "identity"."app_users_kind_frozen"() RETURNS trigger AS $$
BEGIN
    IF NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."external_role" IS DISTINCT FROM OLD."external_role" THEN
        RAISE EXCEPTION 'account %: its kind and outside role cannot change', OLD."id"
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "tg_app_users_kind_frozen"
    BEFORE UPDATE OF "kind", "external_role" ON "identity"."app_users"
    FOR EACH ROW EXECUTE FUNCTION "identity"."app_users_kind_frozen"();
