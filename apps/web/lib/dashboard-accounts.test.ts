import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { renderedText } from './rendered-text.test-helper';
import { DashboardNetworkTiles, dashboardOffered } from '@/components/dashboard-accounts';
import type { SocialAccountsState } from './social-accounts-store';

const state: SocialAccountsState = {
  owner: 'account', status: 'ready', accounts: [], turnedOn: true, images: false, videos: false,
  offered: ['bluesky', 'telegram', 'discord'], counted: [], onTestNetwork: 0, privateOnly: [],
};

describe('dashboard connection choices', () => {
  it('uses only the networks the current account is offered', () => {
    expect(dashboardOffered(state, 'account')).toEqual(state.offered);
    expect(dashboardOffered(state, 'different')).toEqual([]);
    expect(dashboardOffered({ ...state, status: 'loading' }, 'account')).toEqual([]);
    expect(dashboardOffered({ ...state, status: 'failed' }, 'account')).toEqual([]);
    expect(dashboardOffered({ ...state, turnedOn: false }, 'account')).toEqual([]);
  });

  it('renders the offered choices, including destination labels and accessible action names', () => {
    const html = renderToStaticMarkup(createElement(DashboardNetworkTiles, {
      networks: state.offered, privateOnly: [], knownNetworks: ['discord'], leaving: false, leavingTo: null, onConnect: () => {},
    }));
    const buttons = html.match(/<button\b[\s\S]*?<\/button>/g) ?? [];
    expect(buttons.every(button => !button.includes('aria-label='))).toBe(true);
    // Native names follow the rendered words, including the visually hidden action prefix and literal spaces.
    expect(buttons.map(button => renderedText(button).replace(/\s+/g, ' ').trim())).toEqual([
      'Connect Bluesky Profile', 'Connect Telegram Channel or group', 'Add another Discord Channel',
    ]);
    expect(html).not.toContain('LinkedIn');
    expect(html).not.toContain('Instagram');
    expect(html).not.toContain('YouTube');
  });

  it('shows an empty state without offering networks when none are available', () => {
    const html = renderToStaticMarkup(createElement(DashboardNetworkTiles, {
      networks: [], privateOnly: [], knownNetworks: [], leaving: false, leavingTo: null, onConnect: () => {},
    }));
    expect(html).toContain('No social networks are available');
    expect(html).not.toContain('<button');
  });
});
