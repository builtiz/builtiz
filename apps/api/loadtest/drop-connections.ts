import type { DbHandle } from '@builtiz/db';
import { verifyTarget } from './target.ts';

/** The confirmed count includes only successful signals whose original sessions disappeared. */
export interface DisconnectEvidence {
  attempted: number;
  signalled: number;
  confirmed: number;
  complete: boolean;
  confirmedAt: string | null;
}

const CONFIRM_MS = 5_000;
const POLL_MS = 100;

async function beforeDeadline<T>(read: Promise<T>, deadline: number): Promise<T | undefined> {
  let timeout: ReturnType<typeof setTimeout> | number | undefined;
  try {
    return await Promise.race([
      read,
      new Promise<undefined>((resolve) => {
        timeout = setTimeout(resolve, Math.max(0, deadline - Date.now()));
      }),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

/** Inject the fault only into the isolated load test's publishing worker and its queue. */
export async function dropWorkerConnections(handle: DbHandle): Promise<DisconnectEvidence> {
  await verifyTarget(handle);
  const { rows } = await handle.pool.query<{ pid: number; started: string; signalled: boolean }>(`
    select pid, extract(epoch from backend_start)::text as started,
           pg_terminate_backend(pid) as signalled
    from pg_stat_activity
    where datname = current_database() and datname = 'builtiz_loadtest'
      and usename = current_user and pid <> pg_backend_pid()
      and backend_type = 'client backend' and backend_start is not null
      and application_name in ('builtiz-worker', 'builtiz-worker-queue')
  `);
  const signalled = rows.filter((row) => row.signalled === true);
  const evidence: DisconnectEvidence = {
    attempted: rows.length, signalled: signalled.length, confirmed: 0, complete: false, confirmedAt: null,
  };
  if (signalled.length === 0) return evidence;

  // pg_terminate_backend without a timeout confirms the signal, not the exit.
  // Match both PID and start time so a newly connected worker cannot hide the exit of an old session.
  const deadline = Date.now() + CONFIRM_MS;
  while (Date.now() < deadline) {
    try {
      const observed = await beforeDeadline(handle.pool.query<{ remaining: number }>(`
        select count(*)::int as remaining
        from pg_stat_activity a
        join jsonb_to_recordset($1::jsonb) as target(pid int, started text)
          on a.pid = target.pid and extract(epoch from a.backend_start)::text = target.started
        where a.datname = current_database()
      `, [JSON.stringify(signalled)]), deadline);
      const remaining = observed?.rows[0]?.remaining;
      const now = Date.now();
      if (remaining === undefined || now > deadline || !Number.isInteger(remaining) ||
          remaining < 0 || remaining > signalled.length) break;
      evidence.confirmed = signalled.length - remaining;
      if (remaining === 0) {
        evidence.complete = evidence.confirmed === evidence.attempted;
        if (evidence.complete) evidence.confirmedAt = new Date(now).toISOString();
        break;
      }
    } catch {
      // The observer lost its connection, so it cannot confirm this fault.
      break;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(POLL_MS, Math.max(0, deadline - Date.now()))));
  }
  return evidence;
}
