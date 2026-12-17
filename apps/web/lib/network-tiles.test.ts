import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { NetworkTiles } from '../components/network-tiles';

const state = vi.hoisted(() => ({ accounts: [] as { network: string }[], offered: ['discord'], privateOnly: [] }));
vi.mock('./social-accounts-store', () => ({ useSocialAccounts: () => state }));
vi.mock('./network-sign-in-go', () => ({ useLeaving: () => false, useLeavingTo: () => null }));
vi.mock('./connect-form', () => ({ openConnectForm: vi.fn() }));

it.each([false, true])('keeps the visible Discord label in the accessible name (connected: %s)', (connected) => {
  state.accounts = connected ? [{ network: 'discord' }] : [];
  const html = renderToStaticMarkup(createElement(NetworkTiles));
  const button = html.match(/<button\b[^>]*aria-label="([^"]+)"[^>]*>(.*?)<\/button>/);
  expect(button).toBeTruthy();
  const label = Array.from((button?.[2] ?? '').matchAll(/>([^<>]+)</g), (match) => match[1]).join('').trim().toLowerCase();
  expect(label).toBe('discord channel');
  expect(button?.[1]?.toLowerCase()).toContain(label);
});
