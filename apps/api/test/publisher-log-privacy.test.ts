import { afterEach, describe, expect, it, vi } from 'vitest';
import { publishOutcomeLine, publishRecordRetryLine, recordWithRetry } from '../src/publisher.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('publisher diagnostics', () => {
  it('keeps formatter inputs limited to controlled outcomes and waits', () => {
    expect([
      publishOutcomeLine('not_sent', 'before sending'),
      publishOutcomeLine('posted', 'after sending'),
      publishRecordRetryLine(30),
    ]).toEqual([
      '[publish] not_sent before sending; private details omitted',
      '[publish] posted after sending; private details omitted',
      '[publish] outcome recording failed; retrying in 30 s; private details omitted',
    ]);
  });

  it('logs a fixed retry, then preserves the outcome after the database recovers', async () => {
    vi.useFakeTimers();
    const marker = 'https://database.example.test/?password=private';
    const write = vi.fn<() => Promise<'posted'>>().mockRejectedValueOnce(new Error(marker)).mockResolvedValue('posted');
    const lines: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args) => void lines.push(args.map(String).join(' ')));

    const result = recordWithRetry(write);
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(result).resolves.toBe('posted');
    expect(write).toHaveBeenCalledTimes(2);
    expect(lines).toEqual(['[publish] outcome recording failed; retrying in 1 s; private details omitted']);
    expect(lines.join('\n')).not.toContain(marker);
  });
});
