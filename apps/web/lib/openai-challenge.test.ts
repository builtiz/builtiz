import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../app/.well-known/openai-apps-challenge/route';

const path = '/.well-known/openai-apps-challenge';
const host = 'app.builtiz.test';
const example = 'fictional-domain-proof_A+3==';

function read(onHost: string | null = host) {
  return GET(new Request(`https://${host}${path}`, { headers: onHost ? { host: onHost } : {} }));
}

describe('OpenAI domain verification on the hosted app', () => {
  beforeEach(() => {
    vi.stubEnv('SITE_HOST', 'builtiz.test');
    vi.stubEnv('APP_URL', `https://${host}`);
    vi.stubEnv('OPENAI_APPS_CHALLENGE', example);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('serves the exact public challenge without a newline, wrapper or cache', async () => {
    const result = read(host.toUpperCase());
    expect(result.status).toBe(200);
    expect(result.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(result.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await result.text()).toBe(example);
    vi.stubEnv('OPENAI_APPS_CHALLENGE', 'fictional-replacement');
    expect(await read().text()).toBe('fictional-replacement');
  });

  it.each([undefined, '', ' ', 'first second', 'first\nsecond', 'one\r\n'])('stays closed with an absent or invalid value (%j)', async (value) => {
    vi.stubEnv('OPENAI_APPS_CHALLENGE', value);
    const result = read();
    expect(result.status).toBe(404);
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(await result.text()).toBe('');
  });

  it.each([null, 'builtiz.test', 'preview.builtiz.test', 'app.builtiz.test.example', 'app.builtiz.test:8443'])('never verifies another host (%s)', async (other) => {
    expect(read(other).status).toBe(404);
  });

  it('requires a hosted HTTPS app', () => {
    vi.stubEnv('APP_URL', `http://${host}`);
    expect(read().status).toBe(404);
    vi.stubEnv('APP_URL', `https://${host}`);
    vi.stubEnv('SITE_HOST', undefined);
    expect(read().status).toBe(404);
  });
});
