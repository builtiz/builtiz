import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AssistantDraftRequest, FIRST_DRAFT_REQUEST } from '../components/assistant-draft-request';

describe('the connected assistant draft request', () => {
  it('offers one chat request that asks for details and explicitly keeps the result as a draft', () => {
    const html = renderToStaticMarkup(createElement(AssistantDraftRequest, { place: 'settings', noSocialAccounts: false }));
    expect(html).toContain('Copy request');
    expect(html).toContain(FIRST_DRAFT_REQUEST);
    expect(html).toContain('readOnly=""');
    expect(FIRST_DRAFT_REQUEST).toContain('Ask what I want to share and which accounts to use, if any.');
    expect(FIRST_DRAFT_REQUEST).toContain('Save one draft in Builtiz for my review. Don’t schedule or post.');
    expect(html).toContain('Paste this request into your connected assistant.');
    expect(html).toContain('href="/approvals"');
    expect(html).not.toContain('href="/social-accounts"');
  });

  it('retains the manual draft and assistant access paths on empty Approvals', () => {
    const html = renderToStaticMarkup(createElement(AssistantDraftRequest, { place: 'approvals', noSocialAccounts: true }));
    expect(html).toContain(FIRST_DRAFT_REQUEST);
    expect(html).toContain('href="/drafts/new"');
    expect(html).toContain('href="/settings#ai-assistants"');
    expect(html).toContain('href="/social-accounts"');
    expect(html).not.toContain('href="/approvals"');
    expect(html).toContain('The draft will appear here once saved.');
  });

  it('shows the account connection path in Settings when there are no accounts', () => {
    const html = renderToStaticMarkup(createElement(AssistantDraftRequest, { place: 'settings', noSocialAccounts: true }));
    expect(html).toContain('href="/social-accounts"');
    expect(html).toContain('You can start a draft before connecting social accounts.');
  });
});
