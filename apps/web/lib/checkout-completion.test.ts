import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearCompletion, completedInTab, rememberCompletion } from './checkout-completion';

const one = 'txn_00000000000000000000000001';
const two = 'txn_00000000000000000000000002';

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('window', { sessionStorage: {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  } });
});
afterEach(() => { vi.unstubAllGlobals(); });

it('binds a signed-out completion only to a matching open order in the same environment', () => {
  rememberCompletion('sandbox', null, one);
  expect(completedInTab('live', 'owner', one)).toBe(false);
  expect(completedInTab('sandbox', 'other', two)).toBe(false);
  expect(completedInTab('sandbox', 'owner', one)).toBe(true);
  expect(completedInTab('sandbox', 'other', one)).toBe(false);
  expect(completedInTab('sandbox', 'owner', one)).toBe(true);
  clearCompletion('sandbox', 'owner');
  expect(completedInTab('sandbox', 'owner', one)).toBe(false);
});

it('keeps independent link returns and replaces a previous checkout only for its owner', () => {
  rememberCompletion('sandbox', null, one);
  rememberCompletion('sandbox', null, two);
  expect(completedInTab('sandbox', 'owner', one)).toBe(true);
  expect(completedInTab('sandbox', 'other', two)).toBe(true);
  expect(completedInTab('sandbox', 'owner', two)).toBe(false);
  expect(completedInTab('sandbox', 'owner', one)).toBe(false);
  expect(completedInTab('sandbox', 'other', two)).toBe(true);
});

it('recognizes an existing Settings completion following a release', () => {
  window.sessionStorage.setItem('builtiz:sandbox-checkout-completed:owner', one);
  expect(completedInTab('sandbox', 'owner', one)).toBe(true);
  rememberCompletion('sandbox', 'owner', two);
  expect(completedInTab('sandbox', 'owner', two)).toBe(true);
});

it('lets the server decide the status if the browser blocks storage', () => {
  vi.stubGlobal('window', { get sessionStorage() { throw new Error('unavailable'); } });
  rememberCompletion('sandbox', null, one);
  rememberCompletion('sandbox', 'owner', one);
  expect(completedInTab('sandbox', 'owner', one)).toBe(false);
  clearCompletion('sandbox', 'owner');
});
