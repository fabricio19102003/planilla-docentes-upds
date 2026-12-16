-- Session limits for the application database role (audit C2, Phase 0). Run once as a superuser; it only changes
-- two per-role defaults, creates no role and touches no data. Existing sessions are unaffected: the limits apply to
-- connections opened after it runs, so restart the backend and the workers (or wait for pool_recycle) afterwards.
--
--   docker exec -i sipad-db-1 sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' \
--     < deploy/sql/app-role-timeouts.sql
--
-- The role defaults to the user psql connects as; pass -v app_role=<role> to name another one.
-- The values match DB_STATEMENT_TIMEOUT_MS / DB_IDLE_IN_TRANSACTION_TIMEOUT_MS in backend/app/config.py, which the app
-- also sets per connection; this file makes the same limits apply to every other session of that role (psql, workers).
--
--   statement_timeout                      a query that runs longer is cancelled instead of holding a pooled connection
--   idle_in_transaction_session_timeout    a session left "idle in transaction" is closed, releasing its locks
--
-- Exempt by design: pg_dump and pg_restore-driven backups disable both limits themselves, and
-- deploy/scripts/migrate.sh passes PGOPTIONS so Alembic migrations run without them.
--
-- To undo:  ALTER ROLE <role> RESET statement_timeout;  ALTER ROLE <role> RESET idle_in_transaction_session_timeout;
\if :{?app_role}
\else
\set app_role :USER
\endif

ALTER ROLE :"app_role" SET statement_timeout = '30s';
ALTER ROLE :"app_role" SET idle_in_transaction_session_timeout = '60s';

-- Verify: both settings must be listed for the role.
SELECT rolname, unnest(rolconfig) AS setting FROM pg_roles WHERE rolname = :'app_role' ORDER BY 2;
