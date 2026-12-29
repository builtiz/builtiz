import type { DbHandle } from '@builtiz/db';
import { afterEach, expect, test, vi } from 'vitest';
import { dropWorkerConnections } from '../loadtest/drop-connections.ts';

const worker = { pid: 101, started: '1810101234.000101', signalled: true };
const queue = { pid: 102, started: '1810101234.000102', signalled: true };

function fixture(targets: unknown[]) {
  const query = vi.fn()
    .mockResolvedValueOnce({ rows: [{ dedicated: true, marked: true, empty: false }] })
    .mockResolvedValueOnce({ rows: [{ matches: true }] })
    .mockResolvedValueOnce({ rows: [{ foreign_data: false }] })
    .mockResolvedValueOnce({ rows: targets });
  return { query, handle: { pool: { query } } as unknown as DbHandle };
}

afterEach(() => vi.useRealTimers());

test('confirms a worker and queue exit, excluding the producer and other sessions', async () => {
  vi.useFakeTimers();
  const { query, handle } = fixture([worker, queue]);
  query.mockResolvedValueOnce({ rows: [{ remaining: 1 }] });
  query.mockResolvedValueOnce({ rows: [{ remaining: 0 }] });

  const dropped = dropWorkerConnections(handle);
  await vi.advanceTimersByTimeAsync(100);
  const evidence = await dropped;
  expect(evidence).toEqual({
    attempted: 2, signalled: 2, confirmed: 2, complete: true, confirmedAt: new Date().toISOString(),
  });
  const signalSql = query.mock.calls[3]?.[0] as string;
  expect(signalSql).toContain("datname = current_database() and datname = 'builtiz_loadtest'");
  expect(signalSql).toContain("application_name in ('builtiz-worker', 'builtiz-worker-queue')");
  expect(signalSql).toContain('usename = current_user and pid <> pg_backend_pid()');
  expect(signalSql).toContain("backend_type = 'client backend'");
  expect(signalSql).toContain('pg_terminate_backend(pid) as signalled');
  const [confirmationSql, confirmationArgs] = query.mock.calls[4]!;
  expect(confirmationSql).toContain('a.pid = target.pid');
  expect(confirmationSql).toContain('extract(epoch from a.backend_start)::text = target.started');
  expect(JSON.parse(confirmationArgs[0])).toEqual([worker, queue]);
});

test('a producer-only or idle target with no worker sessions cannot prove resilience', async () => {
  const { query, handle } = fixture([]);
  expect(await dropWorkerConnections(handle)).toEqual({
    attempted: 0, signalled: 0, confirmed: 0, complete: false, confirmedAt: null,
  });
  expect(query).toHaveBeenCalledTimes(4);
});

test('unsuccessful signals count towards attempts only', async () => {
  const { query, handle } = fixture([{ ...worker, signalled: false }, queue]);
  query.mockResolvedValueOnce({ rows: [{ remaining: 0 }] });
  expect(await dropWorkerConnections(handle)).toEqual({
    attempted: 2, signalled: 1, confirmed: 1, complete: false, confirmedAt: null,
  });
  expect(JSON.parse(query.mock.calls[4]![1][0])).toEqual([queue]);
});

test('a successful signal without a confirmed exit is incomplete after the bounded window', async () => {
  vi.useFakeTimers();
  const { query, handle } = fixture([worker, queue]);
  query.mockResolvedValue({ rows: [{ remaining: 1 }] });
  const dropped = dropWorkerConnections(handle);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(await dropped).toEqual({
    attempted: 2, signalled: 2, confirmed: 1, complete: false, confirmedAt: null,
  });
});

test('a late confirmation cannot certify that a session exited within the window', async () => {
  vi.useFakeTimers();
  const { query, handle } = fixture([worker]);
  query.mockImplementationOnce(() => new Promise((resolve) => {
    setTimeout(() => resolve({ rows: [{ remaining: 0 }] }), 5_001);
  }));
  const dropped = dropWorkerConnections(handle);
  await vi.advanceTimersByTimeAsync(5_001);
  expect(await dropped).toEqual({
    attempted: 1, signalled: 1, confirmed: 0, complete: false, confirmedAt: null,
  });
});

test('a missing observer reading leaves an unverified fault', async () => {
  const { query, handle } = fixture([worker]);
  query.mockRejectedValueOnce(new Error('observer lost'));
  expect(await dropWorkerConnections(handle)).toEqual({
    attempted: 1, signalled: 1, confirmed: 0, complete: false, confirmedAt: null,
  });
});

test('the disconnect verifies isolation again before signalling any session', async () => {
  const query = vi.fn().mockResolvedValueOnce({ rows: [{ dedicated: false, marked: false, empty: true }] });
  const handle = { pool: { query } } as unknown as DbHandle;
  await expect(dropWorkerConnections(handle)).rejects.toThrow(/separate database/);
  expect(query).toHaveBeenCalledTimes(1);
});
