#!/usr/bin/env bash
set -euo pipefail
: "${PGDATABASE:?Set PGDATABASE to a NEW empty database}"
: "${PGUSER:?Set PGUSER}"
if [[ $# -ne 1 || "${CONFIRM_RESTORE:-}" != "$PGDATABASE" ]]; then
 printf 'Usage: CONFIRM_RESTORE=target_database bash restore-identity.sh backup.dump\n' >&2
 exit 2
fi
archive=$1
pg_restore --list "$archive" >/dev/null
count=$(psql -XAt -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%' AND c.relkind IN ('r','p','v','m','S','f')")
if [[ "$count" != 0 ]]; then
 printf 'Refusing restore: target database is not empty.\n' >&2
 exit 1
fi
pg_restore --single-transaction --exit-on-error --no-owner --no-acl --dbname="$PGDATABASE" "$archive"
printf 'Restored to %s; validate before switching traffic.\n' "$PGDATABASE"
