-- Undo of db-roles-setup.sql: every object owned by the owner role goes back to the bootstrap superuser (the role psql
-- connects as), and every privilege and default privilege of the owner and runtime roles is removed. Run it by
-- deploy/operators/db-roles-setup.sh rollback, and only AFTER the application is back on the bootstrap credentials
-- (previous compose + .env), otherwise the backend loses its access.
--
-- Variables: owner_role, runtime_role (required); finish (COMMIT default, ROLLBACK for --dry-run);
--            drop_roles=1 also drops the two roles (default: they stay, without any privilege).
-- One transaction; a rerun finds nothing left and changes nothing. Prints counts only.
\set ON_ERROR_STOP on
\pset tuples_only on
\pset format unaligned
\set VERBOSITY terse
\if :{?finish}
\else
  \set finish COMMIT
\endif
\if :{?drop_roles}
\else
  \set drop_roles 0
\endif
\if :{?owner_role}
\else
  DO $$ BEGIN RAISE EXCEPTION 'owner_role is required (-v owner_role=NAME)'; END $$;
\endif
\if :{?runtime_role}
\else
  DO $$ BEGIN RAISE EXCEPTION 'runtime_role is required (-v runtime_role=NAME)'; END $$;
\endif

BEGIN;
SET LOCAL lock_timeout = '15s';
SET LOCAL statement_timeout = 0;
SET LOCAL idle_in_transaction_session_timeout = 0;

SELECT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)::text AS is_super \gset
\if :is_super
\else
  DO $$ BEGIN RAISE EXCEPTION 'Run this as the bootstrap superuser (POSTGRES_USER)'; END $$;
\endif

SELECT (to_regrole(:'owner_role') IS NOT NULL)::text AS owner_exists,
       (to_regrole(:'runtime_role') IS NOT NULL)::text AS runtime_exists \gset
\echo owner_role_present=:owner_exists
\echo runtime_role_present=:runtime_exists

\if :owner_exists
  SELECT count(*) AS owned_before FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relowner = to_regrole(:'owner_role')::oid \gset
  \echo before.relations_owned_by_owner=:owned_before
  REASSIGN OWNED BY :"owner_role" TO CURRENT_USER;
\endif
\if :owner_exists
  DROP OWNED BY :"owner_role";
\endif
\if :runtime_exists
  DROP OWNED BY :"runtime_role";
\endif
\if :owner_exists
  SELECT count(*) AS owned_after FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relowner = to_regrole(:'owner_role')::oid \gset
  \echo after.relations_owned_by_owner=:owned_after
\endif
\if :drop_roles
  \if :runtime_exists
    DROP ROLE :"runtime_role";
  \endif
  \if :owner_exists
    DROP ROLE :"owner_role";
  \endif
\else
  \if :runtime_exists
    ALTER ROLE :"runtime_role" RESET ALL;
  \endif
  \if :owner_exists
    ALTER ROLE :"owner_role" RESET ALL;
  \endif
\endif

\echo transaction=:finish
:finish;
