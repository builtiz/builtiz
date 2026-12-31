import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAccountWith } from './current-account';
import { listPostTemplates, putPostTemplate, removePostTemplate } from './post-templates-api';
import { ACCOUNT_HEADER } from './drafts-api';
import { CLIENT_HEADER } from './proxy-rules';

const template = { id: 'c7a17ca0-a5a3-4464-9219-7d65fb03a3cb', name: 'Event', text: 'Join us!' };
const answer = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

afterEach(() => {
  vi.unstubAllGlobals();
  readAccountWith(() => null);
});

describe('account templates API', () => {
  it('reads and mutates only the explicitly named account and retries the same ID', async () => {
    readAccountWith(() => 'owner');
    const fetch = vi.fn()
      .mockResolvedValueOnce(answer({ templates: [template] }))
      .mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValueOnce(answer({ template }))
      .mockResolvedValueOnce(answer({ deleted: true }));
    vi.stubGlobal('fetch', fetch);
    expect(await listPostTemplates('owner')).toEqual([template]);
    await expect(putPostTemplate('owner', template)).rejects.toMatchObject({ status: 0 });
    expect(await putPostTemplate('owner', template)).toEqual(template);
    expect(await removePostTemplate('owner', template.id)).toEqual({ deleted: true });
    expect(fetch.mock.calls[1]).toEqual(fetch.mock.calls[2]);
    for (const [path, init] of fetch.mock.calls) {
      expect(path).toMatch(/^\/api\/post-templates/);
      expect(new Headers(init.headers).get(ACCOUNT_HEADER)).toBe('owner');
      if (init.method !== 'GET') expect(new Headers(init.headers).get(CLIENT_HEADER)).toBe('web');
    }
  });

  it('refuses stale account writes and responses after a sign-in change', async () => {
    readAccountWith(() => 'another');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(putPostTemplate('owner', template)).rejects.toMatchObject({ status: 401 });
    expect(fetch).not.toHaveBeenCalled();
    readAccountWith(() => 'owner');
    fetch.mockImplementationOnce(async () => {
      readAccountWith(() => 'another');
      return answer({ templates: [template] });
    });
    await expect(listPostTemplates('owner')).rejects.toMatchObject({ status: 401 });
  });

  it('rejects malformed data and explains conflicts', async () => {
    readAccountWith(() => 'owner');
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(answer({ templates: [{ ...template, text: 9 }] }))
      .mockResolvedValueOnce(answer({ message: 'Choose another name.' }, 409)));
    await expect(listPostTemplates('owner')).rejects.toMatchObject({ status: 502 });
    await expect(putPostTemplate('owner', template)).rejects.toMatchObject({ status: 409, sentence: 'Choose another name.' });
  });
});
