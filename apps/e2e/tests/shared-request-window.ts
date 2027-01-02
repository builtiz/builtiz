import { execFileSync } from 'node:child_process';
import { expect, test, type TestInfo } from '@playwright/test';
import { E2E } from '../ports.mjs';

function sql(text: string): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  const url = new URL(database || 'postgres://localhost/invalid');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== `/${E2E.database}`) {
    throw new Error('The shared request check requires the isolated browser-test database.');
  }
  return execFileSync('psql', ['-X', database, '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', text]).toString().trim();
}

// The whole browser suite shares one account. An editor session may need several loads and
// saves, so let a nearly spent 600-call minute finish before starting. Never replay a write.
export async function waitForRequestWindow(info: TestInfo) {
  const used = () => Number(sql(`select coalesce(max(calls), 0) from call_limits
    where key = 'account:' || (select id::text from accounts order by created_at limit 1)
    and window_started_at > now() - interval '1 minute'`));
  const calls = used();
  if (calls < 540) return;
  info.setTimeout(info.timeout + 65_000);
  await test.step(`Wait for the shared test account's request window to reset (${calls} calls)`, async () => {
    await expect.poll(used, { timeout: 65_000, intervals: [1000] }).toBeLessThan(540);
  });
}
