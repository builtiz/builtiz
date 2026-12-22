import assert from 'node:assert/strict';
import { test } from 'vitest';
import { loadTarget, processSettings, workerPolicy } from '../loadtest/target.js';

const local = 'postgresql://fixture@127.0.0.1:5252/builtiz_loadtest';

test('requires an explicit, dedicated load database without routing overrides', () => {
  assert.equal(loadTarget(local), local);
  const hosted = 'postgres://fixture@db.example.test:5432/builtiz_loadtest';
  assert.equal(loadTarget(hosted, 'ca.pem'), hosted);
  for (const value of [
    undefined, '', hosted, 'not a URL', 'https://localhost/builtiz_loadtest', 'postgresql:///builtiz_loadtest',
    'postgres://localhost/builtiz', 'postgres://localhost/builtiz_test',
    local + '?database=builtiz', local + '?host=elsewhere', local + '#other',
    'postgres://localhost/other/../builtiz_loadtest',
  ]) assert.throws(() => loadTarget(value), /LOADTEST_DATABASE_URL/);
});

test('invalid inputs do not leak passwords', () => {
  assert.throws(() => loadTarget('postgres://runner:private-value@invalid:port/other'), (error) =>
    error instanceof Error && !String(error).includes('private-value') && !('input' in error));
});

test('worker process settings exclude unrelated provider and database credentials', () => {
  const settings = processSettings({
    PATH: '/bin', PUBLISH_CONCURRENCY: '4', DATABASE_URL: 'app', PGDATABASE: 'app',
    DIRECT_DATABASE_URL: 'app', SMTP_URL: 'mail', BILLING: 'live', X_POST_CAPS: 'on', TOKEN_KEYS: 'real', POSTHOG_KEY: 'analytics',
    NODE_OPTIONS: 'custom', SENTRY_DSN: 'reports', PADDLE_API_KEY: 'provider',
  });
  assert.deepEqual(settings, { PATH: '/bin', PUBLISH_CONCURRENCY: '4' });
});

test('only an explicit no-payment worker policy reaches the rehearsal worker', () => {
  assert.deepEqual(workerPolicy(undefined), { BILLING: 'off' });
  assert.deepEqual(workerPolicy('off'), { BILLING: 'off' });
  assert.deepEqual(workerPolicy('free'), { BILLING: 'free', X_POST_CAPS: 'on' });
  for (const mode of ['sandbox', 'live', 'typo']) assert.throws(() => workerPolicy(mode), /LOADTEST_WORKER_POLICY/);
});
