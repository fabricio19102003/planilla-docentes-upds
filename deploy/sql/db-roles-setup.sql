-- Three database roles for the application (phase2-hardening S1). Run as the bootstrap superuser (POSTGRES_USER) by
-- deploy/operators/db-roles-setup.sh, which supplies every variable below on stdin; passwords never travel in arguments.
--
--   bootstrap superuser   the user psql connects as: db container, backups, restores and this script. Untouched.
--   owner role            owns every object of schema public; used only by Alembic (the migrate compose service).
--   runtime role          SELECT/INSERT/UPDATE/DELETE on tables (alembic_version: SELECT only), USAGE/SELECT/UPDATE on sequences, EXECUTE on functions;
--                         no DDL, no TRUNCATE, no superuser/createdb/createrole; used by the backend and every worker.
--
-- Variables (psql -v / \set):
--   owner_role, runtime_role     required, distinct, not the connecting role, not pg_*
--   owner_password,
--   runtime_password             required only when the role does not exist yet; applied again only with reset_passwords=1
--   expected_heads               required: comma separated Alembic head(s) the database must be on; anything else aborts
--   allow_empty                  1 accepts a database with no application table and no alembic_version (a new server:
--                                the owner role must exist before Alembic creates the schema); default 0
--   changes                      1 (default) applies; 0 only reports (operator `check`)
--   finish                       COMMIT (default) or ROLLBACK (operator `--dry-run`); everything is one transaction
--   reset_passwords              1 sets the passwords of existing roles too (rotation)
--   monitor_role                 optional existing role that receives pg_read_all_stats, inherited (reads pg_stat_statements)
--
-- Idempotent: a rerun finds nothing to move or grant and changes nothing. It prints only counts (key=value), never a
-- name of a table or a password. Extension members (pg_trgm, pg_stat_statements) keep their owner.
-- Undo: deploy/sql/db-roles-rollback.sql.
\set ON_ERROR_STOP on
\pset tuples_only on
\pset format unaligned
\set VERBOSITY terse
\if :{?changes}
\else
  \set changes 1
\endif
\if :{?finish}
\else
  \set finish COMMIT
\endif
\if :{?reset_passwords}
\else
  \set reset_passwords 0
\endif
\if :{?allow_empty}
\else
  \set allow_empty 0
\endif
\if :{?owner_password}
\else
  \set owner_password ''
\endif
\if :{?runtime_password}
\else
  \set runtime_password ''
\endif
\if :{?owner_role}
\else
  DO $$ BEGIN RAISE EXCEPTION 'owner_role is required (-v owner_role=NAME)'; END $$;
\endif
\if :{?runtime_role}
\else
  DO $$ BEGIN RAISE EXCEPTION 'runtime_role is required (-v runtime_role=NAME)'; END $$;
\endif
\if :{?expected_heads}
\else
  DO $$ BEGIN RAISE EXCEPTION 'expected_heads is required (-v expected_heads=REV[,REV])'; END $$;
\endif

BEGIN;
SET LOCAL lock_timeout = '15s';
SET LOCAL statement_timeout = 0;
SET LOCAL idle_in_transaction_session_timeout = 0;
-- A failing statement must not copy a password into the server log.
SET LOCAL log_min_error_statement = panic;
-- A rerun finds the extensions in place: no `already exists, skipping` notice.
SET LOCAL client_min_messages = warning;

SELECT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)::text AS is_super \gset
\if :is_super
\else
  DO $$ BEGIN RAISE EXCEPTION 'Run this as the bootstrap superuser (POSTGRES_USER)'; END $$;
\endif

SELECT (:'owner_role'::text <> :'runtime_role'::text
        AND :'owner_role'::text <> current_user::text AND :'runtime_role'::text <> current_user::text
        AND :'owner_role'::text ~ '^[a-z_][a-z0-9_]*$' AND :'runtime_role'::text ~ '^[a-z_][a-z0-9_]*$'
        AND :'owner_role'::text !~ '^pg_' AND :'runtime_role'::text !~ '^pg_')::text AS names_ok \gset
\if :names_ok
\else
  DO $$ BEGIN RAISE EXCEPTION 'owner_role and runtime_role must be two lowercase names, different from each other, from the bootstrap role and from pg_*'; END $$;
\endif

-- Alembic must be at the head the caller expects: the owner role is about to take over the schema.
SELECT (to_regclass('public.alembic_version') IS NOT NULL)::text AS has_alembic_table \gset
\set at_head false
\if :has_alembic_table
  SELECT (coalesce((SELECT array_agg(version_num::text ORDER BY version_num) FROM public.alembic_version), '{}'::text[])
          = (SELECT array_agg(h ORDER BY h) FROM unnest(string_to_array(:'expected_heads', ',')) AS h))::text AS at_head \gset
\endif
SELECT (to_regclass('public.alembic_version') IS NULL AND NOT EXISTS (
          SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')))::text AS is_empty \gset
\if :allow_empty
  \if :is_empty
    \set at_head true
  \endif
\endif
\echo alembic_at_head=:at_head
\if :changes
  \if :at_head
  \else
    \if :allow_empty
      DO $$ BEGIN RAISE EXCEPTION 'The database is not empty: --empty-database is only for a new server without application tables; use apply without it (nothing was changed)'; END $$;
    \else
      DO $$ BEGIN RAISE EXCEPTION 'Alembic is not at the expected head: run the migration gate first (nothing was changed)'; END $$;
    \endif
  \endif
\endif

-- Counts of what exists now, computed by one temporary function that the final report reuses.
CREATE FUNCTION pg_temp.dbroles_report(owner_role text, runtime_role text) RETURNS TABLE (k text, v bigint)
LANGUAGE plpgsql AS $fn$
DECLARE
  owner_oid oid := to_regrole(owner_role)::oid;
  runtime_oid oid := to_regrole(runtime_role)::oid;
BEGIN
  RETURN QUERY
  WITH objs AS (
    SELECT 'tables'::text AS kind, c.oid AS oid, c.relowner AS owner
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
    UNION ALL
    SELECT 'views', c.oid, c.relowner
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('v', 'm', 'f')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
    UNION ALL
    SELECT 'sequences', c.oid, c.relowner
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'S'
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('e', 'i'))
    UNION ALL
    SELECT 'functions', p.oid, p.proowner
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p', 'a')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    UNION ALL
    SELECT 'types', t.oid, t.typowner
      FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd', 'r')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e')
  ), kinds(kind) AS (VALUES ('tables'), ('views'), ('sequences'), ('functions'), ('types'))
  SELECT kinds.kind || '_total', count(objs.oid) FROM kinds LEFT JOIN objs USING (kind) GROUP BY kinds.kind
  UNION ALL
  SELECT kinds.kind || '_not_owned_by_owner', count(objs.oid) FILTER (WHERE objs.owner IS DISTINCT FROM owner_oid)
    FROM kinds LEFT JOIN objs USING (kind) GROUP BY kinds.kind;

  RETURN QUERY SELECT 'owner_role_present', (owner_oid IS NOT NULL)::int::bigint;
  RETURN QUERY SELECT 'runtime_role_present', (runtime_oid IS NOT NULL)::int::bigint;
  RETURN QUERY SELECT 'pg_stat_statements_installed',
    (SELECT count(*) FROM pg_extension WHERE extname = 'pg_stat_statements');

  IF owner_oid IS NOT NULL THEN
    RETURN QUERY SELECT 'owner_role_unprivileged', count(*)
      FROM pg_roles WHERE oid = owner_oid AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
       AND NOT rolreplication AND NOT rolbypassrls;
    RETURN QUERY SELECT 'owner_can_create_in_public', has_schema_privilege(owner_oid, 'public', 'CREATE')::int::bigint;
  END IF;

  IF runtime_oid IS NOT NULL THEN
    RETURN QUERY SELECT 'runtime_role_unprivileged', count(*)
      FROM pg_roles WHERE oid = runtime_oid AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
       AND NOT rolreplication AND NOT rolbypassrls;
    RETURN QUERY SELECT 'runtime_can_create_in_public', has_schema_privilege(runtime_oid, 'public', 'CREATE')::int::bigint;
    RETURN QUERY SELECT 'runtime_timeouts_set', count(*) FROM pg_roles
      WHERE oid = runtime_oid AND 'statement_timeout=30s' = ANY (rolconfig) AND 'idle_in_transaction_session_timeout=60s' = ANY (rolconfig);
    IF owner_oid IS NOT NULL THEN
      RETURN QUERY SELECT 'runtime_member_of_owner', pg_has_role(runtime_oid, owner_oid, 'MEMBER')::int::bigint;
    END IF;
    RETURN QUERY SELECT 'runtime_tables_missing_dml', count(*)
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> 'alembic_version'
       AND NOT (has_table_privilege(runtime_oid, c.oid, 'SELECT') AND has_table_privilege(runtime_oid, c.oid, 'INSERT')
                AND has_table_privilege(runtime_oid, c.oid, 'UPDATE') AND has_table_privilege(runtime_oid, c.oid, 'DELETE'));
    -- Alembic's own bookkeeping: the application only reads it (startup head check); only the owner role writes it.
    RETURN QUERY SELECT 'runtime_alembic_version_not_read_only', count(*)
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'alembic_version' AND c.relkind = 'r'
       AND NOT (has_table_privilege(runtime_oid, c.oid, 'SELECT') AND NOT has_table_privilege(runtime_oid, c.oid, 'INSERT')
                AND NOT has_table_privilege(runtime_oid, c.oid, 'UPDATE') AND NOT has_table_privilege(runtime_oid, c.oid, 'DELETE'));
    RETURN QUERY SELECT 'runtime_tables_extra_privileges', count(*)
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
       AND (has_table_privilege(runtime_oid, c.oid, 'TRUNCATE') OR has_table_privilege(runtime_oid, c.oid, 'REFERENCES')
            OR has_table_privilege(runtime_oid, c.oid, 'TRIGGER'));
    RETURN QUERY SELECT 'runtime_sequences_missing_privileges', count(*)
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'S'
       AND NOT (has_sequence_privilege(runtime_oid, c.oid, 'USAGE') AND has_sequence_privilege(runtime_oid, c.oid, 'SELECT')
                AND has_sequence_privilege(runtime_oid, c.oid, 'UPDATE'));
    IF owner_oid IS NOT NULL THEN
      -- Future objects of the owner role: tables (4 privileges), sequences (3), functions (1) for the runtime role.
      RETURN QUERY SELECT 'default_privileges_ok', count(*) FROM (
        SELECT a.defaclobjtype, array_agg(x.privilege_type::text ORDER BY x.privilege_type) AS privs
          FROM pg_default_acl a CROSS JOIN LATERAL aclexplode(a.defaclacl) x
         WHERE a.defaclrole = owner_oid AND a.defaclnamespace = 'public'::regnamespace AND x.grantee = runtime_oid
         GROUP BY a.defaclobjtype) s
       WHERE (s.defaclobjtype = 'r' AND s.privs = ARRAY['DELETE', 'INSERT', 'SELECT', 'UPDATE'])
          OR (s.defaclobjtype = 'S' AND s.privs = ARRAY['SELECT', 'UPDATE', 'USAGE'])
          OR (s.defaclobjtype = 'f' AND s.privs = ARRAY['EXECUTE']);
    END IF;
  END IF;
END
$fn$;

SELECT 'before.' || k || '=' || v FROM pg_temp.dbroles_report(:'owner_role', :'runtime_role');

\if :changes
  -- Missing password for a role that has to be created: stop before anything is changed.
  SELECT ((to_regrole(:'owner_role') IS NULL AND :'owner_password' = '')
          OR (to_regrole(:'runtime_role') IS NULL AND :'runtime_password' = ''))::text AS missing_password \gset
  \if :missing_password
    DO $$ BEGIN RAISE EXCEPTION 'A password is required for each role that does not exist yet'; END $$;
  \endif

  -- Roles: created once, attributes converged on every run, passwords only on creation or reset_passwords=1.
  SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L', r.name, r.pw)
    FROM (VALUES (:'owner_role', :'owner_password'), (:'runtime_role', :'runtime_password')) AS r(name, pw)
   WHERE to_regrole(r.name) IS NULL \gexec
  SELECT format('ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', r)
    FROM unnest(ARRAY[:'owner_role', :'runtime_role']) AS r \gexec
  \if :reset_passwords
    SELECT format('ALTER ROLE %I PASSWORD %L', r.name, r.pw)
      FROM (VALUES (:'owner_role', :'owner_password'), (:'runtime_role', :'runtime_password')) AS r(name, pw)
     WHERE r.pw <> '' \gexec
  \endif

  SELECT format('GRANT CONNECT ON DATABASE %I TO %I, %I', current_database(), :'owner_role', :'runtime_role') \gexec
  REVOKE CREATE ON SCHEMA public FROM PUBLIC;
  GRANT USAGE, CREATE ON SCHEMA public TO :"owner_role";
  GRANT USAGE ON SCHEMA public TO :"runtime_role";
  REVOKE CREATE ON SCHEMA public FROM :"runtime_role";

  -- Ownership of every application object of schema public moves from the bootstrap role to the owner role.
  -- Indexes, constraints and owned sequences follow their table; extension members and identity sequences are skipped.
  SELECT format('ALTER TABLE %I.%I OWNER TO %I', n.nspname, c.relname, :'owner_role')
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relowner <> to_regrole(:'owner_role')::oid
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
   ORDER BY c.relname \gexec
  SELECT format('ALTER SEQUENCE %I.%I OWNER TO %I', n.nspname, c.relname, :'owner_role')
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'S' AND c.relowner <> to_regrole(:'owner_role')::oid
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('e', 'i'))
   ORDER BY c.relname \gexec
  SELECT format('%s %I.%I OWNER TO %I',
                CASE c.relkind WHEN 'v' THEN 'ALTER VIEW' WHEN 'm' THEN 'ALTER MATERIALIZED VIEW' ELSE 'ALTER FOREIGN TABLE' END,
                n.nspname, c.relname, :'owner_role')
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('v', 'm', 'f') AND c.relowner <> to_regrole(:'owner_role')::oid
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
   ORDER BY c.relname \gexec
  SET LOCAL search_path = pg_catalog;
  SELECT format('%s %s OWNER TO %I',
                CASE p.prokind WHEN 'p' THEN 'ALTER PROCEDURE' WHEN 'a' THEN 'ALTER AGGREGATE' ELSE 'ALTER FUNCTION' END,
                p.oid::regprocedure, :'owner_role')
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p', 'a') AND p.proowner <> to_regrole(:'owner_role')::oid
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
   ORDER BY p.oid::regprocedure::text \gexec
  RESET search_path;
  SELECT format('%s %I.%I OWNER TO %I', CASE t.typtype WHEN 'd' THEN 'ALTER DOMAIN' ELSE 'ALTER TYPE' END,
                n.nspname, t.typname, :'owner_role')
    FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
   WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd', 'r') AND t.typowner <> to_regrole(:'owner_role')::oid
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e')
   ORDER BY t.typname \gexec

  -- Runtime privileges on what exists. Per object, never ON ALL ..., so extension members keep their own privileges
  -- (pg_stat_statements_reset() must stay out of reach of the runtime role) and a rerun changes nothing.
  SELECT format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.%I TO %I', n.nspname, c.relname, :'runtime_role')
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND c.relname <> 'alembic_version'
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
   ORDER BY c.relname \gexec
  -- alembic_version is the one table the runtime role may only read. On a new server the default privileges give it DML
  -- the moment Alembic creates the table; the first apply after the first migration takes it back.
  SELECT format('GRANT SELECT ON TABLE public.alembic_version TO %I', :'runtime_role')
   WHERE to_regclass('public.alembic_version') IS NOT NULL \gexec
  SELECT format('REVOKE INSERT, UPDATE, DELETE ON TABLE public.alembic_version FROM %I', :'runtime_role')
   WHERE to_regclass('public.alembic_version') IS NOT NULL \gexec
  SELECT format('REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE %I.%I FROM %I', n.nspname, c.relname, :'runtime_role')
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
   ORDER BY c.relname \gexec
  SELECT format('GRANT USAGE, SELECT, UPDATE ON SEQUENCE %I.%I TO %I', n.nspname, c.relname, :'runtime_role')
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'S'
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
   ORDER BY c.relname \gexec
  SET LOCAL search_path = pg_catalog;
  SELECT format('GRANT EXECUTE ON ROUTINE %s TO %I', p.oid::regprocedure, :'runtime_role')
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p', 'a')
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
   ORDER BY p.oid::regprocedure::text \gexec
  RESET search_path;
  -- ...and on what the owner role (Alembic) creates from now on.
  ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"runtime_role";
  ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO :"runtime_role";
  ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO :"runtime_role";

  -- Session limits of the runtime role (same values as DB_STATEMENT_TIMEOUT_MS / DB_IDLE_IN_TRANSACTION_TIMEOUT_MS);
  -- the owner role runs migrations, so it has none.
  ALTER ROLE :"runtime_role" SET statement_timeout = '30s';
  ALTER ROLE :"runtime_role" SET idle_in_transaction_session_timeout = '60s';
  ALTER ROLE :"owner_role" RESET statement_timeout;
  ALTER ROLE :"owner_role" RESET idle_in_transaction_session_timeout;

  -- Already present on the production database (revision b7d9f1a3c5e8); a new server needs it before Alembic runs as the
  -- owner role, which is not allowed to create extensions.
  CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
  -- Needs shared_preload_libraries=pg_stat_statements (compose db command) to collect anything.
  CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA public;
  \if :{?monitor_role}
    -- WITH INHERIT TRUE: a membership without inheritance does not show statement text; a rerun repairs one.
    GRANT pg_read_all_stats TO :"monitor_role" WITH INHERIT TRUE;
  \endif

  SELECT 'after.' || k || '=' || v FROM pg_temp.dbroles_report(:'owner_role', :'runtime_role');
\endif

\echo transaction=:finish
:finish;
