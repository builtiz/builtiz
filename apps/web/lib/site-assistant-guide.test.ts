import { createElement } from 'react';
import { renderedText } from './rendered-text.test-helper';
import { CHOICES } from './assistants';
import { assistantOrder } from './assistant-search';
import { liveNetworks } from './site-claims';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-02T12:00:00Z') });
  vi.stubEnv('SITE_HOST', 'builtiz.test');
  vi.stubEnv('APP_URL', 'https://app.builtiz.test');
  vi.stubEnv('NEXT_PUBLIC_MCP_URL', 'https://app.builtiz.test/mcp');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('assistant guides', () => {
  const clients = [
    ['claude', 'Claude', 'https://app.builtiz.test/mcp', 'Sign in when needed', 'Reconnect'],
    ['chatgpt', 'ChatGPT', 'https://app.builtiz.test/mcp', 'web browser', 'Continue to Builtiz'],
    ['claude-code', 'Claude Code', 'claude mcp add --transport http --scope user builtiz https://app.builtiz.test/mcp', 'all your projects', 'claude mcp login builtiz'],
    ['codex', 'Codex', 'codex mcp add builtiz --url https://app.builtiz.test/mcp', '0.147 or later', 'sign in'],
    ['opencode', 'OpenCode', 'opencode mcp add builtiz --url &quot;https://app.builtiz.test/mcp?auth=required&quot;', 'replace its address across projects', 'opencode mcp auth builtiz'],
    ['gemini', 'Gemini', 'https://app.builtiz.test/mcp', 'personal Google account', 'Connected Apps'],
    ['mistral-vibe', 'Mistral Vibe', 'https://app.builtiz.test/mcp?auth=required', 'permission to manage the organization', 'Add custom connector'],
  ] as const;

  it('renders optional sections as native disclosure panels with reachable fragment targets', async () => {
    const { StoryDisclosure } = await import('../app/(site)/site/assistants/story-disclosure');
    const markup = renderToStaticMarkup(createElement(StoryDisclosure, {
      title: 'More prompts', id: 'prompts', children: createElement('p', { id: 'weekly' }, 'Weekly update example'),
    }));
    expect(markup).toMatch(/^<details[^>]*><summary[^>]*>/);
    expect(markup).not.toMatch(/^<details[^>]*\bopen(?:=|>)/);
    expect(markup).toContain('More prompts');
    expect(markup).toContain('id="prompts"');
    expect(markup).toContain('id="weekly"');
    expect(markup).toContain('Weekly update example');
  });

  it('only generates pages while verification is current', async () => {
    const { generateStaticParams } = await import('../app/(site)/site/assistants/[assistant]/page');
    expect(generateStaticParams().map((param) => param.assistant).sort()).toEqual(clients.map(([id]) => id).sort());
    vi.setSystemTime(new Date('2027-04-01T12:00:00Z'));
    expect(generateStaticParams()).toEqual([{ assistant: 'opencode' }, { assistant: 'mistral-vibe' }]);
    vi.setSystemTime(new Date('2027-04-02T12:00:00Z'));
    expect(generateStaticParams()).toEqual([]);
    vi.setSystemTime(new Date('2026-12-31T12:00:00Z'));
    expect(generateStaticParams().map(({ assistant }) => assistant).sort()).toEqual(clients.filter(([id]) => !['gemini', 'mistral-vibe', 'opencode'].includes(id)).map(([id]) => id).sort());
  });

  it('shows a sample first, followed by setup, authorization, the connection check and first saved draft', async () => {
    vi.stubEnv('SIGNUPS', 'closed');
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'chatgpt' }) }));
    expect(html).not.toContain('aria-label="Setup overview"');
    const ordered = ['id="draft-example"', 'id="example"', 'id="setup"', 'id="connect"', 'id="assistant-access"', 'id="check"', 'id="first-draft-title"', 'id="help"'];
    let previous = -1;
    for (const section of ordered) {
      const position = html.indexOf(section, previous + 1);
      expect(position, section).toBeGreaterThan(previous);
      previous = position;
    }
    const access = renderedText(html.split('id="assistant-access"')[1]!.split('</li>')[0]!);
    expect(access).toContain('Drafts only');
    expect(access).toContain('Allow scheduling');
    expect(access).toContain('schedule, post and unschedule only on the accounts you select');
    expect(access).toContain('Builtiz can’t see what you agreed to in chat.');
    expect(access).toContain('Reading saved templates and account groups is off by default.');
    const draft = html.split('id="first-draft-title"')[1]!.split('</section>')[0]!;
    expect(renderedText(draft)).toContain('After connecting, select @Builtiz in a new chat and send this message.');
    expect(renderedText(draft)).toContain('Don’t schedule or post.');
    expect(draft).toContain('the example draft request');
  });

  it('links directly to every other verified assistant and marks the current guide', async () => {
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    const { shownAssistants } = await import('./site-assistants');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'chatgpt' }) }));
    const siblings = html.split('aria-label="AI assistant guides"')[1]!.split('</nav>')[0]!;
    expect(siblings).toMatch(/<span aria-current="page"[^>]*>[\s\S]*?ChatGPT/);
    expect([...siblings.matchAll(/href="([^"]+)"/g)].map(([, href]) => href))
      .toEqual(assistantOrder(shownAssistants()).filter(({ id }) => id !== 'chatgpt').map(({ id }) => `/assistants/${id}`));
    expect(siblings).toContain('min-h-11');
  });

  it('keeps both photo walk examples linked to their network guides on a direct visit', async () => {
    vi.stubEnv('SIGNUPS', 'closed');
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'chatgpt' }) }));
    const firstDraft = html.split('id="first-draft-title"')[1]!.split('</section>')[0]!;
    expect([...firstDraft.matchAll(/href="(\/networks\/[^"]+)"/g)].map(([, href]) => href))
      .toEqual(['/networks/bluesky?assistant=chatgpt', '/networks/discord?assistant=chatgpt']);
    expect(firstDraft).toContain('Example only.');
    expect(firstDraft).toContain('href="/?assistant=chatgpt&amp;pair=bluesky,discord#example"');
    expect(html).toContain('Preview with ChatGPT');
  });

  it('connects Gemini’s first draft to the same photo walk and identifies the assistant to select', async () => {
    vi.stubEnv('SIGNUPS', 'closed');
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'gemini' }) }));
    const firstDraft = html.split('id="first-draft-title"')[1]!.split('</section>')[0]!;
    expect(renderedText(firstDraft)).toContain('@Builtiz');
    expect(html).toContain('href="https://gemini.google.com/apps"');
    expect(renderedText(html)).toContain('Open Gemini');
    expect(firstDraft).toContain('href="/?assistant=gemini&amp;pair=bluesky,discord#example"');
    expect([...firstDraft.matchAll(/href="(\/networks\/[^"]+)"/g)].map(([, href]) => href))
      .toEqual(['/networks/bluesky?assistant=gemini', '/networks/discord?assistant=gemini']);
  });

  it('connects Mistral Vibe’s first draft to the home comparison and explains cancellation recovery', async () => {
    vi.stubEnv('SIGNUPS', 'closed');
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'mistral-vibe' }) }));
    const text = renderedText(html);
    const firstDraft = html.split('id="first-draft-title"')[1]!.split('</section>')[0]!;
    expect(html).toContain('href="https://chat.mistral.ai/connections"');
    expect(text).toContain('Open Mistral Vibe');
    expect(renderedText(firstDraft)).toContain('open Builtiz in “My connectors”, then choose “Try now” and send this message.');
    const library = html.split('id="prompts"')[1]!.split('</section>')[0]!;
    expect(renderedText(library)).toContain('open Builtiz in “My connectors”, then choose “Try now” and send it.');
    expect(firstDraft).toContain('href="/?assistant=mistral-vibe&amp;pair=bluesky,discord#example"');
    expect([...firstDraft.matchAll(/href="(\/networks\/[^"]+)"/g)].map(([, href]) => href))
      .toEqual(['/networks/bluesky?assistant=mistral-vibe', '/networks/discord?assistant=mistral-vibe']);
    expect(text).toContain('From mistral-mcp-client');
    expect(text).toContain('If Vibe can’t confirm the cancellation, check Scheduled in Builtiz.');
    expect(text).toContain('If the post is still there, open its menu and choose “Move to drafts”.');
  });

  it('connects the OpenCode terminal guide with the home comparison and cancellation recovery', async () => {
    vi.stubEnv('SIGNUPS', 'closed');
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'opencode' }) }));
    const text = renderedText(html);
    const firstDraft = html.split('id="first-draft-title"')[1]!.split('</section>')[0]!;
    expect(firstDraft).toContain('href="/?assistant=opencode&amp;pair=bluesky,discord#example"');
    expect([...firstDraft.matchAll(/href="(\/networks\/[^"]+)"/g)].map(([, href]) => href))
      .toEqual(['/networks/bluesky?assistant=opencode', '/networks/discord?assistant=opencode']);
    expect(text).toContain('From OpenCode');
    expect(text).toContain('opencode mcp auth list');
    const setup = html.split('id="connect"')[1]!.split('</li>')[0]!;
    expect(setup).toMatch(/<code[^>]*>opencode mcp list<\/code>/);
    expect(renderedText(setup)).toMatch(/opencode mcp list.*skip this command.*opencode mcp add builtiz.*If the address differs, stop.*opencode mcp auth builtiz/);
    expect(text).toContain('If OpenCode can’t confirm the cancellation, check Scheduled in Builtiz.');
    expect(text).toContain('If the post is still there, open its menu and choose “Move to drafts”.');
  });

  it.each(['opencode', 'mistral-vibe'])('keeps sign-in and recovery consistent for %s', async (assistant) => {
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant }) }));
    const help = renderedText(html.split('id="questions"')[1]!.split('</section>')[0]!);
    expect(help).toContain('Sign in to Builtiz to preview, save or schedule posts');
    expect(help).not.toContain('preview a post without signing in');
    if (assistant === 'opencode') {
      expect(help).toContain('https://app.builtiz.test/mcp?auth=required');
      expect(help).not.toMatch(/builtiz\.test\/mcp(?!\?auth=required)/);
    }
  });

  it('hides the cross-links if an example network is in review', async () => {
    const { HOSTED_NETWORKS } = await import('./site-claims');
    const original = HOSTED_NETWORKS.discord;
    HOSTED_NETWORKS.discord = 'review';
    try {
      const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
      const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'chatgpt' }) }));
      expect(html).toContain('id="first-draft-title"');
      expect(renderedText(html)).toContain('Save a draft in Builtiz about my next product update. Don’t schedule or post.');
      const mistral = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'mistral-vibe' }) }));
      const firstDraft = mistral.split('id="first-draft-title"')[1]!.split('</section>')[0]!;
      expect(renderedText(firstDraft)).toContain('open Builtiz in “My connectors”, then choose “Try now” and send this message.');
      // The live Bluesky guide is still available in the broader network explorer.
      expect(html).not.toMatch(/href="\/networks\/discord(?:[?"#])/);
      expect(html).not.toContain('pair=bluesky,discord#example');
      expect(html).not.toContain('id="draft-discord"');
      expect(html).not.toContain('href="#draft-discord"');
      expect(html).not.toContain('id="network-discord"');
      expect(html).toContain('Preview with ChatGPT');
    } finally {
      HOSTED_NETWORKS.discord = original;
    }
  });

  it('distinguishes assistant disconnect from social account disconnect', async () => {
    vi.stubEnv('SIGNUPS', 'open');
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'chatgpt' }) }));
    const text = renderedText(html);
    expect(text).toContain('This removes the assistant’s future access only.');
    expect(text).toContain('They can still post unless you unschedule them.');
    expect(text).toContain('Review scheduled posts in Calendar and unfinished assistant drafts in Approvals before disconnecting.');
    expect(text).toContain('Scheduled posts for that account wait on hold until it reconnects.');
    expect(text).not.toContain('Disconnecting does not cancel scheduled posts.');
    expect(html).toContain('href="https://app.builtiz.test/calendar"');
    expect(html).toContain('href="https://app.builtiz.test/approvals"');

    vi.stubEnv('SIGNUPS', 'closed');
    const closed = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'chatgpt' }) }));
    expect(closed).not.toContain('href="https://app.builtiz.test/calendar"');
    expect(closed).not.toContain('href="https://app.builtiz.test/approvals"');
    expect(renderedText(closed)).toContain('Review scheduled posts in Calendar and unfinished assistant drafts in Approvals before disconnecting.');
  });

  describe.each(clients)('%s', (assistant, name, setupText, requirement, action) => {
    it.each(['open', 'closed'])('provides the full guide when registration is %s', async (mode) => {
      vi.stubEnv('SIGNUPS', mode);
      const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
      const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant }) }));
      const main = html.slice(html.indexOf('<article'));
      const visible = main.replace(/<details[\s\S]*?<\/details>/g, '');
      const text = renderedText(visible);
      const title = `Connect ${name} to Builtiz`;
      expect(html).toContain(`"name":"${title}"`);
      expect(text).toContain(title);
      expect(html).not.toMatch(/last tested|we tested|in our test|we did not test|earlier test|20 minutes|pull request|what you ship|bug fix/i);
      const { shownAssistants } = await import('./site-assistants');
      const verified = shownAssistants().find((one) => one.id === assistant)!;
      expect(html).not.toContain(verified.lastTested!);
      expect(html).not.toContain(verified.source.readOn);
      expect(text).toContain('No extra AI fees from Builtiz.');
      expect(text.includes('Builtiz is not open to new accounts yet.')).toBe(mode === 'closed');
      expect(text).toContain('You need a Builtiz account.');
      expect(text).toContain(requirement);
      expect(text).toContain(action);
      const steps = main.split('id="connect"')[1]!.split('</section>')[0]!;
      const cards = steps.split('</ol>')[0]!;
      expect(cards.match(/<li[ >]/g)).toHaveLength(2);
      expect(cards).toContain('Choose what to allow');
      expect(steps).toContain('Check your connection');
      expect(steps).toContain(`href="${verified.source.url}"`);
      expect(steps).toContain(CHOICES[1].label);
      expect(steps).toContain(CHOICES[0].label);
      expect(steps).toContain('haven’t connected any yet');
      expect(steps).toContain('If you reconnect, review your current posting access before choosing Allow again.');
      expect(steps).toContain('Choosing Allow again turns this access off.');
      expect(steps).toContain('can’t schedule or post');
      const firstStep = steps.split('</li>')[0]!;
      expect(renderedText(firstStep)).toContain(setupText);
      expect(firstStep.match(/<button/g)).toHaveLength(assistant === 'claude-code' || assistant === 'opencode' ? 2 : 1);
      expect(firstStep).toMatch(/<button[^>]* disabled=""/);
      if (verified.method === 'command') expect(firstStep).toContain('focus-visible:outline-card');
      expect(main).not.toMatch(/(form|allow|approvals|calendar)-[\w-]+\.webp|Enlarge the permissions screenshot|Show the setup screen|never posts without your yes/i);
      expect(main.indexOf('href="#check"')).toBeLessThan(main.indexOf('id="assistant-access"'));
      expect(steps.indexOf('id="assistant-access"')).toBeLessThan(steps.indexOf('id="check"'));
      expect(steps).toContain('Which social accounts do I have connected to Builtiz?');
      expect(main).toContain('id="help"');
    });

    it('renders the complete interactive guide with a link to pricing and no plan comparison', async () => {
      const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
      const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant }) }));
      for (const id of ['example', 'draft-example', 'first-draft-title', 'setup', 'features', 'networks', 'prompts', 'journey', 'permissions', 'how', 'questions', 'finish']) {
        expect(html.match(new RegExp(`\\sid="${id}"`, 'g')), id).toHaveLength(1);
      }
      const demo = html.split('id="example"')[1]!.split('</section>')[0]!;
      expect(demo).toContain('aria-label="Choose a network"');
      expect(demo.match(/aria-controls="story-draft-result"/g)).toHaveLength(liveNetworks().length);
      for (const { network } of liveNetworks()) expect(demo).toContain(`id="draft-${network}"`);
      expect(demo.match(/aria-pressed="true"/g)).toHaveLength(1);
      for (const { network } of liveNetworks()) expect(html).toContain(`href="#draft-${network}"`);
      const journey = html.split('id="journey"')[1]!.split('</section>')[0]!;
      expect(journey).toContain('aria-label="Explore a sample post"');
      for (const stage of ['Review the draft', 'Choose a time', 'Check each delivery']) expect(journey).toContain(stage);
      expect(journey.match(/aria-pressed="true"/g)).toHaveLength(1);
      expect(renderedText(journey)).toContain('No time set');
      expect(renderedText(demo)).toContain('Don’t schedule or post.');
      expect(renderedText(demo)).toContain('Example only. Nothing is saved or posted.');
      const prompts = html.split('id="prompts"')[1]!.split('</section>')[0]!;
      const cards = [...prompts.matchAll(/<article[^>]*>(.*?)<\/article>/gs)].map(match => renderedText(match[1]!));
      expect(cards).toHaveLength(3);
      expect(cards[0]).toContain('Mastodon');
      expect(cards[0]).toContain('X post');
      expect(cards[0]).toContain('Don’t save, schedule or post.');
      for (const card of cards.slice(1)) {
        expect(card).toContain('one draft');
        expect(card).toContain('Approvals');
        expect(card).toContain('Don’t schedule or post.');
        expect(card).toContain('Drafts only');
      }
      expect(prompts).not.toMatch(/Scheduling access|X paid plan unavailable|approval before scheduling/i);
      expect(renderedText(html)).toContain('If you include X, review and confirm all destinations in Builtiz.');
      expect(html).toContain('href="/pricing"');
      expect(html).not.toMatch(/id="(?:pricing|plans)"|<table\b|\$29\b|\$49\b/);
    });

    it('shows a concrete first draft example without screenshot dependencies', async () => {
      const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
      const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant }) }));
      expect(html).not.toMatch(/(?:form|allow|approvals|calendar)-[\w-]+\.webp/);
      expect(html).not.toContain('aria-label="Close screenshot"');
      expect(renderedText(html)).toContain('Saturday’s free photo walk');
      expect(renderedText(html)).toContain('and bring a phone.');
      expect(renderedText(html)).toContain('Don’t schedule or post.');
      expect(renderedText(html)).toContain('Example only. In Builtiz, find saved drafts in Approvals.');
    });
  });
});
