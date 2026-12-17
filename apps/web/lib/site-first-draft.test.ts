import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHOICES } from './assistants';
import { ASSISTANT_PAGES } from './site-assistant-pages';
import { ASSISTANTS, shownAssistants } from './site-assistants';
import { CLOSED_WORDS } from './site-claims';
import { sampleTopics } from './site-draft-examples';
import { liveNetworkNames } from './site-claims';
import { DEMO_MOMENTS } from './site-demo';
import { pageMetadata } from './site-map';
import { assistantsStructuredData } from './site-structured-data';

const walked = new Date('2026-12-12T12:00:00Z');

async function directory(phase: 'open' | 'closed' | 'first-person' | undefined) {
  vi.useFakeTimers({ now: walked });
  vi.stubEnv('SIGNUPS', phase);
  vi.stubEnv('SITE_HOST', 'builtiz.test');
  vi.stubEnv('APP_URL', 'https://app.builtiz.test');
  const { default: AssistantsPage } = await import('../app/(site)/site/assistants/page');
  return renderToStaticMarkup(createElement(AssistantsPage));
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('the first private draft', () => {
  it.each([
    ['closed', '', 'https://app.builtiz.test/mcp'],
    ['open', 'https://mcp.builtiz.test/custom', 'https://mcp.builtiz.test/custom'],
  ] as const)('offers generic setup separately from verified guides when signup is %s', async (phase, configured, expected) => {
    vi.stubEnv('NEXT_PUBLIC_MCP_URL', configured);
    const html = await directory(phase);
    const setup = html.split('<details id="other-assistants"')[1]!.split('</details>')[0]!;
    expect(setup).not.toMatch(/^[^>]*\sopen(?:[\s=>]|$)/);
    expect(setup).toContain('Using another AI assistant?');
    expect(setup).toContain('We haven’t tested other assistants.');
    expect(setup).toContain('remote MCP');
    expect(setup).toContain(expected);
    expect(setup).toContain('the Builtiz MCP address');
    expect(setup).toContain('without signing in to Builtiz');
    expect(setup).toContain('Use Builtiz to preview the post ‘Hello’.');
    expect(setup).toContain('Sign in to Builtiz in your browser');
    expect(setup).toContain('Choose “Drafts only” before you press Allow');
    expect(html.indexOf('id="other-assistants"')).toBeGreaterThan(html.indexOf('</ul>'));
    for (const assistant of ASSISTANTS.filter((a) => !a.lastTested)) {
      expect(html).not.toContain(`/assistants/${assistant.id}`);
    }
  });

  it('omits generic setup when the configured address is incomplete', async () => {
    vi.stubEnv('NEXT_PUBLIC_MCP_URL', 'https://');
    expect(await directory('open')).not.toContain('id="other-assistants"');
  });

  it.each(['open', 'closed'] as const)('explains AI costs up front with signup %s', async (phase) => {
    const html = await directory(phase);
    const header = html.split('</header>')[0]!;
    expect(header).toContain('Use your existing AI subscription');
    expect(header).toContain('No extra AI fees from Builtiz.');
    expect(html).toContain('your usual AI plan limits apply');
  });

  it.each(['closed', 'first-person', undefined] as const)('keeps signup and app links out of the example when SIGNUPS is %s', async (phase) => {
    const html = await directory(phase);
    expect(html).toContain('You need a Builtiz account to save drafts.');
    expect(html).toContain('Choose your assistant');
    expect(html).toContain(CLOSED_WORDS);
    expect(html).toContain('Example only. Nothing is saved or posted.');
    expect(html).not.toContain('Choose Create account');
    expect(html).not.toContain('href="https://app.builtiz.test/approvals"');
    for (const assistant of shownAssistants(walked)) {
      const link = html.indexOf(`href="/assistants/${assistant.id}"`);
      expect(link).toBeGreaterThan(html.indexOf(CLOSED_WORDS));
    }
  });

  it('shows a complete example to copy and a way to find the saved draft', async () => {
    const html = await directory('open');
    expect(html).not.toContain(CLOSED_WORDS);
    expect(html).toContain('No social account needed.');
    expect(html).toContain('One draft, two versions');
    const demo = html.split('id="draft-example"')[1]!.split('</section>')[0]!;
    const [visible, optional] = demo.split(/<details(?![^>]*\bopen\b)[^>]*>/);
    const release = sampleTopics(liveNetworkNames())[0]!;
    expect(visible).toContain('Your update');
    expect(visible).toContain(release.news);
    expect(visible).toContain(release.bluesky);
    expect(visible).toContain(release.discord);
    expect(visible).not.toMatch(/Save both|Don’t schedule|<button/);
    expect(optional).toContain('See what to ask your assistant');
    expect(optional).toContain('Write a Bluesky post and a Discord message');
    expect(optional).toContain('Save both in one Builtiz draft and show me each version.');
    expect(optional).toContain('Don’t schedule or post.');
    expect(optional).toContain('the message for your assistant');
    expect(html).toContain('href="https://app.builtiz.test/approvals"');
    expect(html).toContain('Read both versions in your chat.');
    expect(html).toContain('Choose &quot;Drafts only&quot; before you press Allow.');
    expect(html).toContain('can read posts and drafts in Builtiz and edit drafts.');
    expect(html).toContain('it can’t schedule or post');
    expect(html).toContain('Choose Create account');
    expect(html).toContain('can’t see your chat');
    expect(html).toContain('Choose a sample topic');
    expect(html).toContain('id="draft-example"');
  });

  it.each(['open', 'closed'] as const)('shows the Settings steps as a plain paragraph with signup %s', async (phase) => {
    const html = await directory(phase);
    const sample = html.split('id="try"')[1]!.split('</section>')[0]!;
    expect(sample).not.toMatch(/<details|<summary|aria-expanded=|<p[^>]*\bhidden\b/);
    expect(sample).toMatch(/<p[^>]*>Already connected\?[^<]*Settings[^<]*AI assistants[^<]*Change[^<]*Drafts only[^<]*Save changes\.<\/p>/);
  });

  it('gives both audiences the same news as Home, with a different voice', () => {
    const examples = sampleTopics(liveNetworkNames());
    expect(examples.map((sample) => sample.name)).toEqual(DEMO_MOMENTS.map((moment) => moment.label));
    const facts = [[/Telegram/, /Discord/], [/twice/i, /schedule posts/], [/Mastodon/, /free/i], [/Builtiz/, new RegExp(`${liveNetworkNames().length} networks`)]];
    for (const [index, sample] of examples.entries()) {
      expect(new Set([sample.news, sample.bluesky, sample.discord]).size).toBe(3);
      for (const words of [sample.news, sample.bluesky, sample.discord]) {
        expect(words).not.toMatch(/save .*draft|show me both|don’t schedule|write a .*post/i);
      }
      for (const fact of facts[index]!) {
        expect(sample.bluesky).toMatch(fact);
        expect(sample.discord).toMatch(fact);
      }
    }
    const limited = sampleTopics(['Bluesky', 'Discord']);
    expect(limited.map((sample) => sample.name)).toEqual(['A fix', 'A milestone']);
    expect(limited.at(-1)?.news).toContain('2 networks');
  });

  it('answers the account question consistently in search, social cards and structured data', () => {
    const description = 'Use one AI assistant to save an unpublished draft in Builtiz. You need a Builtiz account. No social account is needed to draft.';
    expect(pageMetadata('/assistants', walked)).toMatchObject({ description, openGraph: { description }, twitter: { description } });
    expect(assistantsStructuredData('https://builtiz.test')['@graph']).toContainEqual(expect.objectContaining({ '@type': 'CollectionPage', description }));
  });

  it('explains saved permissions in the steps of each draft-first guide', () => {
    expect(shownAssistants(walked).length).toBeGreaterThan(0);
    for (const assistant of shownAssistants(walked)) {
      const setup = ASSISTANT_PAGES[assistant.id]!.connect!;
      // Connection guides render both live options from CHOICES, covered by site-assistant-guide.test.ts.
      if (setup.guide) continue;
      const allow = setup.steps.find((step) => step.kind === 'allow');
      expect(allow?.line, assistant.id).toContain(`A new connection starts with "${CHOICES[0].label}"`);
      expect(allow?.line, assistant.id).toContain('Existing connections use your saved choice.');
      expect(allow?.line, assistant.id).toContain(`"${CHOICES[1].label}", then press Allow`);
    }
  });
});
