import { RULES, type Network } from '@builtiz/connectors/rules';
import { HOSTED_NETWORKS } from './site-claims';
import { demoNote, DEMO_MOMENTS, isSampleText, type DemoMoment } from './site-demo';

export const SCHEDULE_NETWORKS = ['bluesky', 'linkedin', 'discord'] as const;
export const showSchedule = SCHEDULE_NETWORKS.every((network) => HOSTED_NETWORKS[network] === 'live');
export type ScheduleNetwork = (typeof SCHEDULE_NETWORKS)[number];
export const SAMPLE_TIMES = ['9:00 AM', '12:30 PM', '4:00 PM'] as const;

// Only examples have prewritten versions. Typing a new post never rewrites it.
const EXAMPLES: Record<DemoMoment['id'], Record<ScheduleNetwork, string>> = {
  release: {
    bluesky: 'Builtiz now posts to Telegram and Discord. Which network should we add next?',
    linkedin: 'A changelog tells you what changed. Now we can schedule a short announcement for Telegram and a walkthrough for Discord from one Builtiz draft.',
    discord: 'You can now schedule updates for this channel in Builtiz. Here’s how to connect Discord: https://builtiz.com/networks/discord',
  },
  fix: {
    bluesky: 'Ever clicked Allow twice to connect an assistant to Builtiz? Once is enough now.',
    linkedin: 'We found a confusing step in Builtiz. People could approve an assistant and immediately get asked again. We removed the second prompt and fixed how we show unfinished connections.',
    discord: 'Fixed the double prompt when connecting an assistant. If you stop halfway through setup, the unfinished connection won’t appear in Settings.',
  },
  launch: {
    bluesky: 'How long can a Mastodon post be? It depends where you post. We built a free checker. https://builtiz.com/tools/mastodon-character-limit',
    linkedin: 'Mastodon accounts can have different character limits. Our new free tool checks the limit for your account before you write. No Builtiz account needed.',
    discord: 'Posting to Mastodon too? Drop your Mastodon address into our new checker to see your character limit. https://builtiz.com/tools/mastodon-character-limit',
  },
  milestone: {
    bluesky: 'Six networks now work with Builtiz, including Bluesky. Where else do you share your updates?',
    linkedin: 'Builtiz now supports six networks. We keep the short announcement, the LinkedIn story and the community update in one draft. We can review all three together.',
    discord: 'Discord is one of six places you can post with Builtiz. The others are Bluesky, Mastodon, LinkedIn, Telegram and X.',
  },
};

// A reset follows the shared words while keeping the previous version available to undo.
type Edits = Partial<Record<ScheduleNetwork, string | { previous: string }>>;
export interface DemoVersions {
  edits: Edits;
  // Only switch entries when changing drafts, never for each keystroke.
  others: ReadonlyMap<string, Edits>;
}

export const NO_VERSIONS: DemoVersions = { edits: {}, others: new Map() };

export function switchDraft(versions: DemoVersions, before: string, after: string, typed: boolean): DemoVersions {
  if (before === after) return versions;
  if (typed && !isSampleText(before) && !isSampleText(after)) return versions;
  const others = new Map(versions.others);
  if (Object.keys(versions.edits).length) others.set(before, versions.edits);
  // A new draft may start with the exact words of an earlier one. Only "Put my words back" restores its edits.
  if (typed && !isSampleText(after)) return { edits: {}, others };
  const edits = others.get(after) ?? {};
  others.delete(after);
  return { edits, others };
}

export function changeVersion(versions: DemoVersions, network: ScheduleNetwork, text: string | null, currentText = ''): DemoVersions {
  const edit = versions.edits[network];
  const previous = typeof edit === 'string' ? edit : edit?.previous ?? currentText;
  return { ...versions, edits: { ...versions.edits, [network]: text ?? { previous } } };
}

export function schedulePosts(shared: string, versions: DemoVersions) {
  const moment = DEMO_MOMENTS.find((example) => example.text === shared);
  return SCHEDULE_NETWORKS.map((network) => {
    const edit = versions.edits[network];
    const example = moment ? EXAMPLES[moment.id][network] : undefined;
    const version = typeof edit === 'string' ? edit : edit === undefined ? example : undefined;
    const text = version ?? shared;
    const previous = typeof edit === 'object' ? edit.previous : undefined;
    const note = demoNote(network, text);
    const problem = !text.trim() ? 'Add some text.' : note.tone === 'over' ? note.detail : null;
    return { network, name: RULES[network].name, text, previous, own: version !== undefined, sample: example !== undefined && version === example, note, problem };
  });
}

export type SchedulePost = ReturnType<typeof schedulePosts>[number];

export function previewText(network: Network, shared: string, posts: SchedulePost[]): string {
  return posts.find((post) => post.network === network)?.text ?? shared;
}
