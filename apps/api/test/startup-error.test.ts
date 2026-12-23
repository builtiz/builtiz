import { describe, expect, it } from 'vitest';
import { startupErrorLine } from '../src/startup-error.js';

describe('startup error logs', () => {
  it('keeps the reason but removes database query values and connection credentials', () => {
    const privateWords = 'private-post-words';
    const query = new Error(`Failed query: insert into posts (text) values ($1)\nparams: ${privateWords}`, {
      cause: new Error('division by zero'),
    });
    expect(startupErrorLine('api', query)).toBe('[api] failed to start: division by zero');

    const privatePassword = 'private-password';
    const otherPrivate = 'other-private';
    const address = new Error(
      `connect refused at postgresql://owner:${privatePassword}@db.example/app?sslmode=require&password=${otherPrivate}`,
    );
    const line = startupErrorLine('worker', address);
    expect(line).toBe(
      '[worker] failed to start: connect refused at postgresql://[redacted]@db.example/app?sslmode=require&password=[redacted]',
    );
    expect(line).not.toContain(privateWords);
    expect(line).not.toContain(privatePassword);
    expect(line).not.toContain(otherPrivate);
  });

  it('keeps a startup reason on one bounded line', () => {
    const line = startupErrorLine('video-worker', new Error(`first line\n${'x'.repeat(400)}`));
    expect(line).not.toContain('\n');
    expect(line.length).toBe('[video-worker] failed to start: '.length + 300);
  });
});
