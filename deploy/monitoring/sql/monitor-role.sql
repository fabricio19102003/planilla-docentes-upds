-- Read-only role for the UPDS monitor's daily slow-query summary. Run ONCE per database container, as the
-- bootstrap superuser, after pg_stat_statements is preloaded (shared_preload_libraries; see README.md):
--
--   docker exec -i sipad-db-1    sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -v dbname="$POSTGRES_DB"' < sql/monitor-role.sql
--   docker exec -i examenes-db-1 sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -v dbname="$POSTGRES_DB"' < sql/monitor-role.sql
--
-- The role has no password and is only reached through `docker exec` and the container's local unix socket. It can
-- read statistics, nothing else.
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'upds_monitor') THEN
    CREATE ROLE upds_monitor LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;
  END IF;
END
$$;

GRANT pg_read_all_stats TO upds_monitor;
GRANT CONNECT ON DATABASE :"dbname" TO upds_monitor;
ALTER ROLE upds_monitor SET default_transaction_read_only = on;
ALTER ROLE upds_monitor SET statement_timeout = '5s';
