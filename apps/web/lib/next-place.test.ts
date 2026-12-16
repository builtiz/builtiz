import { describe, expect, it } from 'vitest';
import { nextPlace } from './next-place';

describe('where to go after signing in', () => {
  it('is the place asked for, when it is a place in this app', () => {
    expect(nextPlace('/drafts/11111111-2222-4333-8444-555555555555')).toBe('/drafts/11111111-2222-4333-8444-555555555555');
    expect(nextPlace('/settings')).toBe('/settings');
    expect(nextPlace('/week?x=1')).toBe('/week?x=1');
    expect(nextPlace('/')).toBe('/');

  });
  it('is the start for anything else', () => {
    for (const asked of [null, undefined, '', 'https://evil.example', '//evil.example', '/\\evil.example', 'drafts', '/api/drafts', '/sign-in', '/sign-in?next=/x', '/set-up', '/new-password?token=t', '/\t/evil.example', '/\n/evil.example', ' //evil.example', '/./api/drafts', '/x/../api/drafts', '/x/../sign-in', 'javascript:alert(1)', '/.//evil.example', '/..//evil.example/x?y=1', '/a/..//evil.example', '/%2e//evil.example', '/%2E%2e//evil.example', '/drafts/..//evil.example', '/drafts/../settings', '/a b', '/%2F%2Fevil.example/..//evil.example\\x']) {
      expect([asked, nextPlace(asked)]).toEqual([asked, '/']);
    }
  });

  it('is the start for an address that answers as a machine, not a screen, however it is spelled', () => {
    for (const asked of ['/mcp', '/mcp/x', '/.well-known/oauth-authorization-server', '/%61pi/auth/sign-out', '/API/drafts', '/%41pi/x', '/%6Dcp', '/%2Ewell-known/x', '/%73ign-in', '/Sign-In', '/%zz']) {
      expect([asked, nextPlace(asked)]).toEqual([asked, '/']);
    }
    // A screen whose address only looks like one of them stays.
    expect(nextPlace('/mcpx')).toBe('/mcpx');
    expect(nextPlace('/assistants/allow?client_id=a%2Fb')).toBe('/assistants/allow?client_id=a%2Fb');
  });
  it('refuses a machine address however it is spelled: a sign after its name, or letters encoded twice', () => {
    for (const machine of ['/api;x/y', '/api%3fx', '/api%00', '/%2561pi/x', '/x/%252e%252e/api', '/mcp;x', '/.well-known%2fx', '/API.x']) expect(nextPlace(machine), machine).toBe('/');
    expect(nextPlace('/apis-and-more')).toBe('/apis-and-more');
  });
});
