import type { Network } from '@builtiz/connectors/rules';
import { networkPages, type ShownNetworkPage } from './site-networks';
import { isCheckNetwork } from './post-checker';

interface GuideStory {
  brand: string;
  title: string;
  heading: string;
  accent: 'violet' | 'blue' | 'sand' | 'green' | 'rose';
  partner: Network;
  counterpart: string;
  brief: string;
  firstNote: string;
  secondNote: string;
  /** Example date and time, shared between scheduling and delivery results. */
  schedule: string;
  delivered: string;
}

// Each guide shares one fictional brief across its two versions, the assistant request and the delivery example.
// Private channel instructions are kept out of the public version, which seeds the checker.
const stories: Partial<Record<Network, GuideStory>> = {
  linkedin: {
    brand: 'Studio North',
    title: 'Saturday photo walk',
    heading: 'One photo walk, two ways to tell the story',
    accent: 'violet',
    partner: 'discord',
    counterpart: 'Saturday photo walk crew: meet at the library steps on Saturday morning. Bring your phone and arrive a little early if you can help greet newcomers. Reply if you can help.',
    brief: 'Write two invitations to a free photo walk this Saturday morning. Meet at the library steps and bring a phone.',
    firstNote: 'Start with a question. Give a first-time visitor a reason to join.',
    secondNote: 'Speak to the regulars. Ask who can help greet new members.',
    schedule: 'Thursday · 9 am in New York',
    delivered: 'Thursday · 9:02 am in New York',
  },
  bluesky: {
    brand: 'Pebble Desk',
    title: 'Plain text export release',
    heading: 'One release, two ways to share it',
    accent: 'blue',
    partner: 'linkedin',
    counterpart: 'We added plain text export to Pebble Desk so you can take your weekly notes with you. You’ll find Export on the notes page. Try it on your next review and tell us which format would help you most. Details: https://example.com/pebble',
    brief: 'Announce that Pebble Desk now exports weekly notes as plain text. The Export action is on the notes page. Link to https://example.com/pebble and ask which format people would like next.',
    firstNote: 'Lead with the update. Leave room for the link and an invitation to try it.',
    secondNote: 'Explain why the feature helps and where readers can find it.',
    schedule: 'Tuesday · 9 am in New York',
    delivered: 'Tuesday · 9:02 am in New York',
  },
  mastodon: {
    brand: 'Sunday Letterbox',
    title: 'Weekly newsletter',
    heading: 'Share the same issue in two ways',
    accent: 'sand',
    partner: 'bluesky',
    counterpart: 'A weekly update needs just three things: what changed, who needs to know and what comes next. This Sunday Letterbox has examples to try. https://example.com/letterbox',
    brief: 'Announce the latest Sunday Letterbox issue. It covers three ways to turn project notes into a weekly update. Start with what changed, who needs to know and what comes next. Use https://example.com/letterbox.',
    firstNote: 'Give readers one idea they can use. Capitalize each word in the tag.',
    secondNote: 'Choose a short takeaway that earns the click. Keep the link in view.',
    schedule: 'Sunday · 8 am in New York',
    delivered: 'Sunday · 8:02 am in New York',
  },
  x: {
    brand: 'Stone and Grain',
    title: 'Saturday café hours',
    heading: 'One café update, two audiences',
    accent: 'sand',
    partner: 'linkedin',
    counterpart: 'We’re opening Stone and Grain early this Saturday for neighbours visiting the market. Join us from 8 am for fresh bread and coffee. We’ll stay open until 2 pm. See our weekend menu at https://example.com/menu',
    brief: 'Announce that Stone and Grain is open early on Saturday. It opens at eight in the morning and closes at two in the afternoon. Fresh bread and coffee will be available. Include https://example.com/menu.',
    firstNote: 'Lead with the opening hours. Include the menu address.',
    secondNote: 'Add the reason for the early opening and invite local readers.',
    schedule: 'Friday · 11 am in New York',
    delivered: 'Friday · 11:02 am in New York',
  },
  discord: {
    brand: 'Fix-It Club',
    title: 'Saturday repair workshop',
    heading: 'Help volunteers and welcome visitors',
    accent: 'rose',
    partner: 'bluesky',
    counterpart: 'Got something small that needs fixing? Join Fix-It Club this Saturday at ten in the morning at the community centre. Volunteers will help you try the repair. Beginners welcome!',
    brief: 'Invite people to the Fix-It Club repair workshop this Saturday at ten in the morning at the community centre. Volunteers should arrive 15 minutes early to lay out tools. Ask volunteers about spare screwdrivers. Keep those staff instructions in the private Discord version.',
    firstNote: 'Speak to the volunteers. Include the early arrival time and equipment request.',
    secondNote: 'Welcome visitors. Leave volunteer tasks in the private message.',
    schedule: 'Thursday · 4 pm in New York',
    delivered: 'Thursday · 4:02 pm in New York',
  },
  telegram: {
    brand: 'Cedar Circle',
    title: 'Sunday garden planting',
    heading: 'Remind members and invite neighbours',
    accent: 'green',
    partner: 'linkedin',
    counterpart: 'We’re preparing the community garden at Cedar Circle this Sunday at ten in the morning. Meet by the garden gate, bring gloves and help us plant new beds. New volunteers are welcome.',
    brief: 'Announce Cedar Circle planting day this Sunday at ten in the morning. Meet by the garden gate and bring gloves. In the private Telegram group, remind members to bring water. Include photos showing the meeting spot and planting beds.',
    firstNote: 'Put the time and meeting spot first. Keep the photo caption short.',
    secondNote: 'Explain what neighbours can help with and welcome new volunteers.',
    schedule: 'Friday · 3 pm in New York',
    delivered: 'Friday · 3:02 pm in New York',
  },
  instagram: {
    brand: 'Harbor Sketches',
    title: 'Puffin sketch reveal',
    heading: 'A carousel and a short invitation',
    accent: 'rose',
    partner: 'bluesky',
    counterpart: 'We’re sharing two ideas from Harbor Sketches: a square puffin character study and a wider desk scene. Which composition would you like us to develop next?',
    brief: 'Introduce the Harbor Sketches puffin as a character study and show a wider desk scene. Ask which composition readers prefer.',
    firstNote: 'Let the two illustrations do the talking. Ask one clear question in the caption.',
    secondNote: 'Describe both compositions in words and invite people to share an idea.',
    schedule: 'Tuesday · 10 am in New York',
    delivered: 'Tuesday · 10:02 am in New York',
  },
  youtube: {
    brand: 'Paper Trail',
    title: 'A short writing tutorial',
    heading: 'A video lesson and a short post',
    accent: 'violet',
    partner: 'linkedin',
    counterpart: 'Paper Trail has a short tutorial on turning a week of rough notes into a useful editorial update. Follow three steps: choose what changed, explain why it matters and add a next step. Try them on your own notes.',
    brief: 'Introduce a Paper Trail tutorial on turning a week of rough notes into a short editorial update. Give readers three steps and ask them to try the idea.',
    firstNote: 'Use a descriptive video title and review who can watch the clip.',
    secondNote: 'Share the three useful steps so readers can try them on their own.',
    schedule: 'Wednesday · 10 am in New York',
    delivered: 'Wednesday · 10:02 am in New York',
  },
};

export function guideStory(slug: Network): GuideStory | undefined {
  return stories[slug];
}

export function companion(page: ShownNetworkPage, pages = networkPages()) {
  return pages.find((other) => other.slug === stories[page.slug]?.partner && !other.inReview);
}

export function guidePair(page: ShownNetworkPage, other = companion(page)) {
  const story = stories[page.slug];
  if (!story || !other || story.partner !== other.slug || other.inReview || page.inReview || !isCheckNetwork(page.slug) || !isCheckNetwork(other.slug)) return;
  const privateFirst = page.slug === 'telegram' || page.slug === 'discord';
  return {
    id: `guide-${page.slug}`,
    title: `${story.title} · ${page.name} and ${other.name}`,
    storyTitle: story.title,
    brand: story.brand,
    schedule: story.schedule,
    delivered: story.delivered,
    sharedVersion: privateFirst ? 'second' as const : 'first' as const,
    first: { network: page.slug, text: page.example.text, name: page.name },
    second: { network: other.slug, text: story.counterpart, name: other.name },
  };
}

export type GuidePair = NonNullable<ReturnType<typeof guidePair>>;

export function guidePairs() {
  const pages = networkPages();
  return pages.flatMap((page) => guidePair(page, companion(page, pages)) ?? []);
}
