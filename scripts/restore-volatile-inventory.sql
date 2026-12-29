-- Read-only aggregate inventory for the hosted recovery drill.
-- Run this file with psql -X -v ON_ERROR_STOP=1 -v backup_at=... -v retention_at=... -f this-file.
-- Requires an already authorized connection that can see all rows of the three inventory tables.
-- Use the same UTC instants on the isolated restore and source. The report describes
-- the current rows at each query's snapshot. retention_at is the cleanup cut-off,
-- and cannot reconstruct the old source database.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL timezone = 'UTC';
SET LOCAL statement_timeout = '30s';
-- PostgreSQL raises an error when row-level security would filter a query under this
-- setting. It does not grant access or bypass RLS. A restricted role must fail the
-- inventory rather than return counts that conceal rows, including child tokens.
SET LOCAL row_security = off;

-- Fail on missing, non-finite, future, or reversed timestamps.
SELECT 1 / CASE WHEN isfinite(:'backup_at'::timestamptz) AND isfinite(:'retention_at'::timestamptz)
  AND :'backup_at'::timestamptz <= :'retention_at'::timestamptz
  AND :'retention_at'::timestamptz <= transaction_timestamp()
  THEN 1 ELSE 0 END AS valid_times \gset

WITH times AS (
  SELECT :'backup_at'::timestamptz AS backup_at, :'retention_at'::timestamptz AS retention_at
), refresh_inventory AS (
  SELECT r.created_at, r.revoked_at, r.rotated_at, r.expires_at,
    (r.expires_at < t.retention_at - interval '1 day' OR r.revoked_at < t.retention_at - interval '1 day')
      AND NOT EXISTS (
        SELECT 1 FROM public.auth_oauth_access_tokens a
        WHERE a.refresh_token_id = r.id
          AND (a.expires_at IS NULL OR a.expires_at >= t.retention_at - interval '1 day')
      ) AS cleanup_eligible
  FROM public.auth_oauth_refresh_tokens r CROSS JOIN times t
), refresh_summary AS (
  SELECT
    count(*) AS total,
    count(*) FILTER (WHERE created_at < t.backup_at) AS before_backup,
    count(*) FILTER (WHERE created_at = t.backup_at) AS at_backup,
    count(*) FILTER (WHERE created_at > t.backup_at) AS after_backup,
    count(*) FILTER (WHERE created_at IS NULL) AS unknown_created_at,
    count(*) FILTER (WHERE created_at < t.backup_at AND cleanup_eligible IS TRUE) AS before_backup_cleanup_eligible,
    count(*) FILTER (WHERE created_at < t.backup_at AND cleanup_eligible IS NOT TRUE) AS before_backup_after_cleanup,
    count(*) FILTER (WHERE created_at < t.backup_at AND revoked_at >= t.backup_at) AS old_rows_revoked_since_backup,
    count(*) FILTER (WHERE created_at < t.backup_at AND rotated_at >= t.backup_at) AS old_rows_rotated_since_backup,
    -- A conservative inventory of apparently current rows, not an authorization verdict.
    count(*) FILTER (WHERE created_at < t.backup_at AND revoked_at IS NULL
      AND (expires_at IS NULL OR expires_at > t.retention_at)) AS old_rows_unrevoked_and_unexpired
  FROM refresh_inventory CROSS JOIN times t
), limit_inventory AS (
  SELECT c.window_started_at, c.calls,
    c.window_started_at < t.retention_at - interval '2 days'
      OR (c.key LIKE 'email-to:%' AND c.window_started_at < t.retention_at - interval '1 hour')
      OR (c.key LIKE 'email-to-day:%' AND c.window_started_at < t.retention_at - interval '1 day') AS cleanup_eligible
  FROM public.call_limits c CROSS JOIN times t
), limit_summary AS (
  SELECT
    count(*) AS total,
    count(*) FILTER (WHERE window_started_at < t.backup_at) AS window_before_backup,
    count(*) FILTER (WHERE window_started_at = t.backup_at) AS window_at_backup,
    count(*) FILTER (WHERE window_started_at > t.backup_at) AS window_after_backup,
    count(*) FILTER (WHERE window_started_at < t.backup_at AND cleanup_eligible) AS before_backup_cleanup_eligible,
    count(*) FILTER (WHERE window_started_at < t.backup_at AND NOT cleanup_eligible) AS before_backup_after_cleanup,
    coalesce(sum(calls::bigint) FILTER (WHERE window_started_at < t.backup_at AND NOT cleanup_eligible), 0) AS retained_pre_backup_window_calls
  FROM limit_inventory CROSS JOIN times t
)
SELECT jsonb_build_object(
  'sampled_at', transaction_timestamp(),
  'backup_at', t.backup_at,
  'retention_at', t.retention_at,
  'refresh_tokens', to_jsonb(r),
  'call_limits', to_jsonb(c)
)
FROM times t CROSS JOIN refresh_summary r CROSS JOIN limit_summary c;

ROLLBACK;
