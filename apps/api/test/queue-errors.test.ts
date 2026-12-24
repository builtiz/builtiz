import { describe, expect, it } from 'vitest';
import { queueErrorLine } from '@builtiz/queue';

describe('queue error logs', () => {
  it('keeps a safe driver code without logging private connection or query details', () => {
    const privatePassword = 'private-database-password';
    const privatePostWords = 'private-post-words';
    const error = Object.assign(
      new Error(`connect refused at postgresql://owner:${privatePassword}@db.example/app; params: ${privatePostWords}`),
      { code: 'ECONNRESET' },
    );

    const line = queueErrorLine(error);

    expect(line).toBe('[queue] error; private details omitted');
    expect(line).not.toContain(privatePassword);
    expect(line).not.toContain(privatePostWords);
    expect(line).not.toContain('postgresql://');
  });

  it('drops untrusted codes and never stringifies an unknown value', () => {
    const marker = 'private-token';
    expect(queueErrorLine({ code: `BAD ${marker}`, message: marker })).toBe(
      '[queue] error; private details omitted',
    );
    expect(queueErrorLine({ code: 'PRIVATE_TOKEN_123', message: marker })).toBe(
      '[queue] error; private details omitted',
    );
    expect(queueErrorLine({ toString: () => marker })).toBe('[queue] error; private details omitted');
  });
});
