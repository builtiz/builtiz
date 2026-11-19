#!/usr/bin/env bash
# Restore drill: dump a database, restore the dump into an empty database, and
# check that every table came back with the same number of rows.
#
#   SOURCE_URL=postgresql://... TARGET_URL=postgresql://... scripts/restore-drill.sh
#
# TARGET_URL must point at an empty database: the drill refuses to restore over data.
# Run it on a quiet database, or the counts will differ by what changed during the dump.
# pg_dump must be the same major version as the server, or newer.
# The script never prints a connection string, so its output is safe to paste or log.
set -euo pipefail

: "${SOURCE_URL:?Set SOURCE_URL to the database to back up}"
: "${TARGET_URL:?Set TARGET_URL to an empty database to restore into}"

workdir="$(mktemp -d)"
trap 'rm -rf "$workdir"' EXIT
dump="$workdir/drill.dump"

# Every table outside Postgres' own schemas.
count_rows() {
  psql "$1" -X -A -t -v ON_ERROR_STOP=1 <<'SQL'
select format('select %L || ''|'' || count(*) from %I.%I;', n.nspname || '.' || c.relname, n.nspname, c.relname)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%'
order by 1
\gexec
SQL
}

existing="$(psql "$TARGET_URL" -X -A -t -v ON_ERROR_STOP=1 -c \
  "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%'")"
if [ "$existing" != "0" ]; then
  echo "FAIL: the target database already has $existing tables. Use an empty database." >&2
  exit 1
fi

echo "server: $(psql "$SOURCE_URL" -X -A -t -c 'show server_version')   pg_dump: $(pg_dump --version | awk '{print $3}')"

start=$(date +%s)
pg_dump --format=custom --no-owner --no-privileges --file "$dump" "$SOURCE_URL"
dumped=$(date +%s)
pg_restore --no-owner --no-privileges --exit-on-error --dbname "$TARGET_URL" "$dump"
restored=$(date +%s)

count_rows "$SOURCE_URL" > "$workdir/source.txt"
count_rows "$TARGET_URL" > "$workdir/target.txt"

echo "dump: $(du -h "$dump" | cut -f1), $((dumped - start)) s; restore: $((restored - dumped)) s; tables: $(wc -l < "$workdir/source.txt")"
if diff -u "$workdir/source.txt" "$workdir/target.txt" > "$workdir/diff.txt"; then
  echo "PASS: every table has the same number of rows"
  awk -F'|' '{ printf "  %-40s %s\n", $1, $2 }' "$workdir/source.txt"
else
  echo "FAIL: row counts differ (table|rows, source then target)"
  cat "$workdir/diff.txt"
  exit 1
fi
