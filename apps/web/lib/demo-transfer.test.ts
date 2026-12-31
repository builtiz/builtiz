import { describe, expect, it } from 'vitest';
import { copyVersions, readVersions } from './demo-transfer';

describe('moving demo text into a new draft', () => {
  it('keeps line breaks, international text, and delimiter-like copy without transferring times or accounts', () => {
    const text = 'Our news\n\n--- Builtiz · linkedin ---\nnot a destination';
    const posts = [{ network: 'bluesky', text: '🪶\n\\line\n', account: 'hidden' }, { network: 'discord', text: '  Hello!  ' }];
    const raw = copyVersions(text, posts);
    expect(raw).not.toContain('hidden');
    expect(readVersions(raw.replaceAll('\n','\r\n'))).toEqual({ text, versions: { bluesky: posts[0]!.text, discord: posts[1]!.text } });
  });
  it('rejects other clipboard text, repeated or unknown destinations and oversized versions', () => {
    const post = { network: 'linkedin', text: 'hello' };
    for (const raw of ['my clipboard', copyVersions('text', [post, post]), copyVersions('text', [{ ...post, network: 'accountId' }]), copyVersions('text', [{ ...post, text: 'a'.repeat(10001) }])]) {
      expect(readVersions(raw)).toBeNull();
    }
  });
});
