import { describe, expect, it } from 'vitest';
import { publishOutcomeLine, publishRecordRetryLine } from '../src/publisher.js';

describe('publisher diagnostics', () => {
  it('keeps post, attempt and database details out of controlled outcome lines', () => {
    const privateValues = [
      '0d33939e-45f5-47f0-8984-f246072973fa',
      'https://database.example.test/?password=private',
      'provider-token-private',
    ];
    const lines = [
      publishOutcomeLine('not_sent', 'before sending'),
      publishOutcomeLine('posted', 'after sending'),
      publishRecordRetryLine(30),
    ];

    expect(lines).toEqual([
      '[publish] not_sent before sending; private details omitted',
      '[publish] posted after sending; private details omitted',
      '[publish] outcome recording failed; retrying in 30 s; private details omitted',
    ]);
    for (const value of privateValues) expect(lines.join('\n')).not.toContain(value);
  });
});
