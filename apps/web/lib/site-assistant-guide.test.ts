import { renderedText } from './rendered-text.test-helper';
import { CHOICES } from './assistants';
import { shownAssistants } from './site-assistants';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/public/site/calendar-week-phone.webp', () => ({ default: { src: '/site/calendar-week-phone.webp', width: 940, height: 700 } }));

// Next supplies dimensions when importing a picture. Vitest normally returns only a URL.
vi.mock('../app/(site)/site/assistants/[assistant]/pictures', () => {
  const pictures = Object.fromEntries(['claude', 'claude-code', 'codex', 'chatgpt'].map((id) => [id, { src: '/' + id + '.webp', width: 800, height: 600 }]));
  const allowPictures = Object.fromEntries(Object.entries(pictures).map(([id, picture]) => [
    id, { ...picture, src: '/allow-' + id + '.webp' },
  ]));
  return { APPROVALS_PHONE_PICTURES: pictures, ALLOW_PICTURES: allowPictures, FORM_PICTURES: pictures };
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-12T12:00:00Z') });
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
    ['claude', 'Claude', 'https://app.builtiz.test/mcp', 'Team or Enterprise', 'Reconnect'],
    ['chatgpt', 'ChatGPT', 'https://app.builtiz.test/mcp', 'web browser', 'Continue to Builtiz'],
    ['claude-code', 'Claude Code', 'claude mcp add --transport http --scope user builtiz https://app.builtiz.test/mcp', 'all your projects', 'claude mcp login builtiz'],
    ['codex', 'Codex', 'codex mcp add builtiz --url https://app.builtiz.test/mcp', '0.147 or later', 'Already connected in ChatGPT'],
  ] as const;

  it('only generates pages while verification is current', async () => {
    const { generateStaticParams } = await import('../app/(site)/site/assistants/[assistant]/page');
    expect(generateStaticParams().map((param) => param.assistant).sort()).toEqual(clients.map(([id]) => id).sort());
    vi.setSystemTime(new Date('2027-04-01T12:00:00Z'));
    expect(generateStaticParams()).toEqual([]);
  });

  it('links only the two draft examples to network guides on a direct visit', async () => {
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

  it('hides the cross-links if an example network is in review', async () => {
    const { HOSTED_NETWORKS } = await import('./site-claims');
    const original = HOSTED_NETWORKS.discord;
    HOSTED_NETWORKS.discord = 'review';
    try {
      const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
      const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'chatgpt' }) }));
      expect(html).not.toContain('id="first-draft-title"');
      expect(html).not.toMatch(/href="\/networks\/(bluesky|discord)"/);
      expect(html).toContain('Preview with ChatGPT');
    } finally {
      HOSTED_NETWORKS.discord = original;
    }
  });

  it('keeps the calendar examples without a link to the two-network demo when Discord is unavailable', async () => {
    const claims = await import('./site-claims');
    const live = claims.liveNetworks().filter(({ network }) => network !== 'discord');
    const networks = vi.spyOn(claims, 'liveNetworks').mockReturnValue(live);
    try {
      const { GuideExamples } = await import('../app/(site)/site/assistants/[assistant]/guide-examples');
      const html = renderToStaticMarkup(GuideExamples({ assistant: shownAssistants()[0]! }));
      expect(html).toContain('Upcoming');
      expect(html).not.toContain('#draft-example');
    } finally {
      networks.mockRestore();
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
      const main = html.split('<article')[1]!;
      const visible = main.replace(/<details[\s\S]*?<\/details>/g, '');
      const text = renderedText(visible);
      const title = `Connect ${name} to Builtiz`;
      expect(html).toContain(`"name":"${title}"`);
      expect(text).toContain(title);
      expect(html).not.toMatch(/last tested|we tested|in our test|we did not test|earlier test|20 minutes|pull request|what you ship|bug fix/i);
      const verified = shownAssistants().find((one) => one.id === assistant)!;
      expect(html).not.toContain(verified.lastTested!);
      expect(html).not.toContain(verified.source.readOn);
      expect(text).toContain('No extra AI fees from Builtiz.');
      expect(text.includes('Builtiz is not open to new accounts yet.')).toBe(mode === 'closed');
      expect(text).toContain('You need a Builtiz account.');
      expect(text).toContain(requirement);
      expect(text).toContain(action);
      expect(text.split(setupText)).toHaveLength(2);
      expect(main).toContain(`Connect in ${assistant === 'codex' ? 2 : 3} steps`);
      const firstStep = main.split('Step 2.')[0]!.replace(/<dialog[^>]*>[\s\S]*?<\/dialog>/g, '');
      expect(firstStep.match(/<button/g)).toHaveLength(1);
      expect(firstStep).toMatch(/<button[^>]* disabled=""/);
      if (assistant === 'claude-code' || assistant === 'codex') {
        expect(firstStep).toMatch(/<button[^>]*focus-visible:outline-card/);
      }
      if (assistant === 'claude' || assistant === 'chatgpt') {
        const menu = firstStep.split('</ol>')[0]!.split('<ol ').at(-1)!;
        expect(menu.match(/<li /g)).toHaveLength(3);
        expect(renderedText(menu)).toContain(assistant === 'claude' ? 'Pluginsthen Addthen Add custom connector' : 'Pluginsthen Addthen Add custom MCP server');
      }
      const setup = visible.split('id="connect"')[1]!.split('id="check"')[0]!;
      expect(renderedText(setup)).toContain('New connections start with “Drafts only”. Existing connections use your saved choice.');
      const permissionFigure = setup.split('<figure')[1]!.split('</figure>')[0]!;
      expect(permissionFigure).toContain('Enlarge the permissions screenshot');
      expect(permissionFigure).toContain(`src="/allow-${assistant}.webp"`);
      expect(permissionFigure).toContain(`alt="Allow ${name} to use Builtiz?`);
      expect(permissionFigure).toContain('cannot check what you agreed to in chat');
      expect(permissionFigure).toContain('With “Drafts only”, you schedule or post yourself.');
      expect(permissionFigure).toContain('“Drafts only” is selected.');
      expect(permissionFigure).not.toContain('“Allow scheduling” is selected.');
      expect(main).toContain('Allow scheduling');
      expect(main).not.toMatch(/Schedule after you confirm|never posts without your yes/i);
      expect(main).toContain('haven’t connected any yet');
      expect(main).toContain('Builtiz can’t see your chat');
      expect(main).toContain('can’t schedule or post');
      expect(main).not.toMatch(/Save a draft in Builtiz that says|id="questions"|Save your first draft|Delete app/);
      const sections = ['id="first-draft-title"', 'id="connect"', CHOICES[0].label, CHOICES[1].label, 'id="check"', 'Which social accounts do I have connected to Builtiz?', 'id="prompts"', 'id="help"'];
      let previous = -1;
      for (const part of sections) {
        const position = main.indexOf(part, previous + 1);
        expect(position, part).toBeGreaterThan(previous);
        previous = position;
      }
      expect(visible).not.toContain('What happens');
      expect(main).toContain('What happens');
      expect(main.split('href="/assistants#draft-example"')).toHaveLength(2);
      if (assistant === 'codex') {
        expect(text).toContain('turn one idea into posts for each network');
        expect(text).toContain('Successfully logged in.');
        expect(main.indexOf('href="#check"')).toBeLessThan(main.indexOf('codex mcp add'));
        expect(main).toContain('~/.codex/config.toml');
        expect(visible).not.toContain('config.toml');
      }
      if (assistant === 'chatgpt') {
        expect(main).toContain('Show the setup screen');
        expect(visible).not.toContain('/brand/builtiz-icon.png');
        expect(main).toContain('Optional Builtiz icon');
        expect(main).toContain('/brand/builtiz-icon.png');
        expect(text).toContain('@Builtiz');
      }
    });

    it('shows four examples separately from setup', async () => {
      const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
      const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant }) }));
      const example = html.split('<fieldset')[1]!.split('</fieldset>')[0]!;
      expect(example.match(/type="radio"/g)).toHaveLength(4);
      expect(example).toMatch(/checked=""[^>]*value="event"|value="event"[^>]*checked=""/);
      expect(example).toContain('/site/calendar-week-phone.webp');
      expect(renderedText(example)).toContain('Friday at 2 PM');
      expect(example).toContain('The time is a suggestion. Nothing is scheduled.');
      expect(example).toContain('A phone is enough.');
      expect(renderedText(html)).toContain('Saturday’s free photo walk');
      expect(renderedText(html)).toContain('and bring a phone.');
      expect(example).toContain('Join us for a free photo walk');
      expect(example).toContain('Saturday’s photo walk is on.');
      expect(example).toContain('Launch');
      expect(example).toContain('Upcoming');
      // Enlarge the illustrations without turning any sample into a real post.
      expect(example.replace(/<dialog[^>]*>[\s\S]*?<\/dialog>/g, '')).not.toMatch(/<button|<form/);
      expect(example).toContain('aria-label="Close screenshot"');
      expect(html).toContain('href="/assistants#draft-example"');
    });
  });
});
