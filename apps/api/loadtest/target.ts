import type { DbHandle } from '@builtiz/db';

/** The load runner migrates, clears jobs and can disconnect other clients. Never infer its target. */
export function loadTarget(input: string | undefined, caFile?: string): string {
  const invalid = 'Set LOADTEST_DATABASE_URL to a direct Postgres URL with a user, host, port and /builtiz_loadtest only. Remote targets require DATABASE_CA_FILE.';
  let url: URL;
  try {
    url = new URL(input ?? '');
  } catch {
    throw new Error(invalid);
  }
  if (
    !input || !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.username || !url.hostname || !url.port || Number(url.port) === 0 || url.port === '6543' ||
    url.pathname !== '/builtiz_loadtest' || !input.endsWith('/builtiz_loadtest') ||
    input.split('/').length !== 4 || /[?#\s\\]/.test(input) ||
    (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && !caFile?.trim())
  ) throw new Error(invalid);
  return url.href;
}

/** The fake network and worker have no reason to inherit mail, publishing or billing credentials. */
export function processSettings(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const settings: NodeJS.ProcessEnv = {};
  for (const name of ['PATH', 'DATABASE_CA_FILE', 'PUBLISH_CONCURRENCY']) {
    if (env[name]) settings[name] = env[name];
  }
  return settings;
}

/** Explicitly opt into the Free worker configuration. Never inherit billing settings from a developer's shell. */
export function workerPolicy(mode: string | undefined): { BILLING: 'off' | 'free'; X_POST_CAPS?: 'on' } {
  if (!mode || mode === 'off') return { BILLING: 'off' };
  if (mode === 'free') return { BILLING: 'free', X_POST_CAPS: 'on' };
  throw new Error('LOADTEST_WORKER_POLICY must be off or free.');
}

/** Mark an empty instance once. A restored application database can also have the test name. */
export async function verifyTarget({ pool }: DbHandle) {
  const refusal = new Error('Use a separate database containing only load test data');
  const { rows: [target] } = await pool.query(`
    select current_database() = 'builtiz_loadtest' as dedicated,
           to_regclass('public.builtiz_loadtest_owner') is not null as marked,
           not exists (
             select from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where c.relkind in ('r', 'p', 'f', 'm') and n.nspname not in ('pg_catalog','information_schema')
               and n.nspname not like 'pg_toast%'
           ) as empty`);
  if (!target?.dedicated) throw refusal;
  if (target.empty && !target.marked) {
    await pool.query(`create table public.builtiz_loadtest_owner as
      select oid as database_oid from pg_database where datname = current_database()`);
    return;
  }
  if (!target.marked) throw refusal;
  const { rows: [owner] } = await pool.query(`
    select database_oid = (select oid from pg_database where datname = current_database()) as matches
    from public.builtiz_loadtest_owner`);
  if (!owner?.matches) throw refusal;
  const { rows: [data] } = await pool.query(`
    select exists(select 1 from public.auth_users)
        or exists(select 1 from public.memberships)
        or exists(select 1 from public.social_accounts)
        or exists(select 1 from public.posts where social_account_id is not null
                  or text is null or text !~ '^loadtest [a-f0-9]{8} [0-9]+$')
        or exists(select 1 from public.drafts d where not exists (
                    select 1 from public.posts p where p.draft_id = d.id))
        or exists(select 1 from public.draft_texts where text !~ '^loadtest [a-f0-9]{8} [0-9]+$')
        or exists(select 1 from pg_class where relnamespace = 'public'::regnamespace and relrowsecurity
                  and row_security_active(oid)) as foreign_data`);
  if (data?.foreign_data !== false) throw refusal;
}
