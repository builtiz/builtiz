import { describe, expect, it } from 'vitest';
import { nextPlace } from './next-place';

describe('where to go after signing in', () => {
  it('is the place asked for, when it is a place in this app', () => {
    expect(nextPlace('/drafts/11111111-2222-4333-8444-555555555555')).toBe('/drafts/11111111-2222-4333-8444-555555555555');
    expect(nextPlace('/settings')).toBe('/settings');
    expect(nextPlace('/week?x=1')).toBe('/week?x=1');
    expect(nextPlace('/')).toBe('/');
    // Read the way a browser reads it: the dots are resolved, and it is still a place here.
    expect(nextPlace('/drafts/../settings')).toBe('/settings');
  });
  it('is the start for anything else', () => {
    for (const asked of [null, undefined, '', 'https://evil.example', '//evil.example', '/\\evil.example', 'drafts', '/api/drafts', '/sign-in', '/sign-in?next=/x', '/set-up', '/new-password?token=t', '/\t/evil.example', '/\n/evil.example', ' //evil.example', '/./api/drafts', '/x/../api/drafts', '/x/../sign-in', 'javascript:alert(1)', '/%2F%2Fevil.example/..//evil.example\\x']) {
      expect([asked, nextPlace(asked)]).toEqual([asked, '/']);
    }
  });
});
