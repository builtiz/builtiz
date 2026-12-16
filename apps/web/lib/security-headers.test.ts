import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config';
import { SECURITY_HEADERS } from './security-headers';

describe('the headers every page and answer of the web app carries, on the site host and the app host', () => {
  it('forbids drawing any page inside a frame, in both ways browsers read it', () => {
    const sent = Object.fromEntries(SECURITY_HEADERS.map(({ key, value }) => [key.toLowerCase(), value]));
    expect(sent['content-security-policy']).toBe("frame-ancestors 'none'");
    expect(sent['x-frame-options']).toBe('DENY');
  });

  it('tells browsers not to guess a file type, and to send only the origin to other sites', () => {
    const sent = Object.fromEntries(SECURITY_HEADERS.map(({ key, value }) => [key.toLowerCase(), value]));
    expect(sent['x-content-type-options']).toBe('nosniff');
    expect(sent['referrer-policy']).toBe('strict-origin-when-cross-origin');
  });

  it('is what the app is built with, for every address and with no host named, so both hosts send it', async () => {
    const config = await nextConfig('phase-development-server');
    const rules = await config.headers!();
    expect(rules).toEqual([{ source: '/:path*', headers: SECURITY_HEADERS }]);
    // A rule that named a host (`has`) or left addresses out (`missing`) would cover one host or some pages only.
    for (const rule of rules) expect(Object.keys(rule).sort()).toEqual(['headers', 'source']);
  });
});
