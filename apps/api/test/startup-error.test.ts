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
    const addressLine = startupErrorLine(
      'worker',
      new Error(`connect refused at postgresql://owner:${privatePassword}@db.example/app`),
    );
    expect(addressLine).toBe(
      '[worker] failed to start: connect refused at postgresql://[redacted]@db.example/app',
    );
    expect(addressLine).not.toContain(privatePassword);

    const secretKeys = [
      'password',
      'pass',
      'token',
      'secret',
      'key',
      'sslpassword',
      'Access_Token',
      'refresh_token',
      'CLIENT_SECRET',
      'api_key',
      'webhook_secret',
    ] as const;
    for (const [index, key] of secretKeys.entries()) {
      const marker = `private-${index}`;
      const line = startupErrorLine(
        'worker',
        new Error(`connect refused at postgresql://db.example/app?${key}=${marker}&keynote=public&monkey=public`),
      );
      expect(line).toContain(`${key}=[redacted]`);
      expect(line).not.toContain(marker);
      expect(line).toContain('keynote=public&monkey=public');
    }
    expect(addressLine).not.toContain(privateWords);
  });

  it('keeps a startup reason on one bounded line', () => {
    const line = startupErrorLine('video-worker', new Error(`first line\n${'x'.repeat(400)}`));
    expect(line).not.toContain('\n');
    expect(line.length).toBe('[video-worker] failed to start: '.length + 300);
  });
});
