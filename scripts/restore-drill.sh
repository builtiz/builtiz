#!/usr/bin/env bash
# Restore drill: dump a database, restore the dump into an empty database, and
# check that every table came back with the same number of rows and that the
# large-object OIDs match.
#
#   SOURCE_URL=postgresql://... TARGET_URL=postgresql://... scripts/restore-drill.sh
#
# SOURCE_URL must point at a database with user tables, and TARGET_URL at a fresh database.
# Keep both isolated and quiet while the drill runs.
# pg_dump must be the same major version as the server, or newer.
# Treat PostgreSQL diagnostics as private. They can contain database or row details.
set -euo pipefail
umask 077

: "${SOURCE_URL:?Set SOURCE_URL to the database to back up}"
: "${TARGET_URL:?Set TARGET_URL to an empty database to restore into}"

workdir="$(mktemp -d)"
trap 'rm -rf "$workdir"' EXIT
dump="$workdir/drill.dump"

# Each ordinary or partitioned table outside Postgres' own schemas. Count only
# its own rows so a partition's rows are not counted twice.
count_rows() {
  psql "$1" -X -A -t -v ON_ERROR_STOP=1 <<'SQL'
select format('select %L || ''|'' || count(*) from only %I.%I;', format('%I.%I', n.nspname, c.relname), n.nspname, c.relname)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\_%' escape '\'
order by n.nspname collate "C", c.relname collate "C"
\gexec
SQL
}

# Large objects do not belong to a user schema or table. Compare the sorted
# metadata OIDs, including empty objects. This does not check their bytes.
list_large_objects() {
  psql "$1" -X -A -t -v ON_ERROR_STOP=1 -c 'select oid from pg_catalog.pg_largeobject_metadata order by oid'
}

count_rows "$SOURCE_URL" > "$workdir/source.txt"
if [ ! -s "$workdir/source.txt" ]; then
  echo "FAIL: the source database has no user tables. Check the backup source." >&2
  exit 1
fi
list_large_objects "$SOURCE_URL" > "$workdir/source-large-objects.txt"

# A database with custom schemas, views, sequences, routines, types,
# extensions or large objects is also occupied, even when it has no
# ordinary tables. Large-object metadata also includes empty large objects.
require_empty_target() {
  local occupied
  occupied="$(psql "$TARGET_URL" -X -A -t -v ON_ERROR_STOP=1 <<'SQL'
select exists (
  select 1 from pg_catalog.pg_namespace
  where nspname not in ('public', 'pg_catalog', 'information_schema') and nspname not like 'pg\_%' escape '\'
  union all
  select 1 from pg_catalog.pg_depend
  where refclassid = 'pg_catalog.pg_namespace'::regclass and refobjid = to_regnamespace('public')
  union all
  select 1 from pg_catalog.pg_extension where extname <> 'plpgsql'
  union all
  select 1 from pg_catalog.pg_largeobject_metadata
);
SQL
)"
  if [ "$occupied" != "f" ]; then
    echo "FAIL: the target database already contains objects. Use a fresh database." >&2
    exit 1
  fi
}
require_empty_target

echo "server: $(psql "$SOURCE_URL" -X -A -t -c 'show server_version')   pg_dump: $(pg_dump --version | awk '{print $3}')"

start=$(date +%s)
pg_dump --format=custom --no-owner --no-privileges --file "$dump" "$SOURCE_URL"
dumped=$(date +%s)
count_rows "$SOURCE_URL" > "$workdir/source-after-dump.txt"
if ! cmp -s "$workdir/source.txt" "$workdir/source-after-dump.txt"; then
  echo "FAIL: source table counts changed during the dump. Keep the source quiet and try again." >&2
  exit 1
fi
list_large_objects "$SOURCE_URL" > "$workdir/source-large-objects-after-dump.txt"
if ! cmp -s "$workdir/source-large-objects.txt" "$workdir/source-large-objects-after-dump.txt"; then
  echo "FAIL: source large-object inventory changed during the dump. Keep the source quiet and try again." >&2
  exit 1
fi
# The dump may take time. Recheck immediately before restoring.
# Keep the target isolated throughout: a separate restore connection still
# leaves a window in which a concurrent writer could add an object.
require_empty_target
restore_started=$(date +%s)
pg_restore --no-owner --no-privileges --single-transaction --exit-on-error --dbname "$TARGET_URL" "$dump"
restored=$(date +%s)

count_rows "$TARGET_URL" > "$workdir/target.txt"
list_large_objects "$TARGET_URL" > "$workdir/target-large-objects.txt"
if ! cmp -s "$workdir/source-large-objects.txt" "$workdir/target-large-objects.txt"; then
  echo "FAIL: large-object inventory differs after restore. The restore has committed. Keep the target isolated and use a fresh target for another drill." >&2
  exit 1
fi

echo "dump: $(du -h "$dump" | cut -f1), $((dumped - start)) s; restore: $((restored - restore_started)) s; tables: $(wc -l < "$workdir/source.txt")"
if diff -u "$workdir/source.txt" "$workdir/target.txt" > "$workdir/diff.txt"; then
  echo "PASS: every table has the same number of rows and large-object OIDs match"
  awk -F'|' '{ printf "  %-40s %s\n", $1, $2 }' "$workdir/source.txt"
else
  echo "FAIL: row counts differ (table|rows, source then target)"
  cat "$workdir/diff.txt"
  exit 1
fi
