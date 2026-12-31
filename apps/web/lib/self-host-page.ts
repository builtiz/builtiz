/**
 * What /docs/self-host says, as plain data, so one test can hold it to the guide it is written from
 * (docs/self-host.md, self-host-page.test.ts). The page is the short way to a running copy; settings, backups and
 * updates stay in the guide, at the release a person runs, because a shortened restore could post twice.
 *
 * `readFrom` is a fingerprint of the guide's section of the same name when this page was last read against it. When
 * the guide's section changes, the test fails: read both again, change the words here if they need it, then put in the
 * new fingerprint the test prints.
 */
import type { PublishedRelease } from './site-pages';

/** Text between backticks is drawn as code. */
export type SelfHostBlock =
  | { text: string }
  | { warning: string }
  | { bullets: string[] }
  | { command: string; what: string }
  | { steps: { title: string; text: string; command?: string; what?: string }[] }
  | { outcomes: { says: string; means: string; next: string }[] };

export interface SelfHostSection {
  id: string;
  /** The guide's own heading, word for word. */
  title: string;
  readFrom: string;
  blocks: SelfHostBlock[];
}

export function selfHostSections({ version }: Pick<PublishedRelease, 'version'>): SelfHostSection[] {
  return [
    {
      id: 'what-you-need',
      title: 'What you need',
      readFrom: 'dc2f4c1df831',
      blocks: [
        {
          bullets: [
            'A computer with Docker, and Compose 2.24.4 or later. Docker Desktop includes it.',
            'About 5 GB of free disk and 4 GB of memory for Docker.',
            'Git, to get the files and to update them.',
            'One free port: 3002 to try it, 3001 to run it for real.',
          ],
        },
      ],
    },
    {
      id: 'get-a-release',
      title: 'Get a release',
      readFrom: 'e997b0e76c16',
      blocks: [
        { command: `git clone --branch v${version} https://github.com/builtiz/builtiz.git`, what: 'the command that gets the release' },
        { command: 'cd builtiz', what: 'the command that opens its folder' },
        { text: 'Git says you are in a "detached HEAD" state. That is right: you are on the release, not on a branch.' },
      ],
    },
    {
      id: 'try-it',
      title: 'Try it',
      readFrom: '628b1aab4200',
      blocks: [
        { text: 'This copy has a made-up Bluesky beside it. It needs no real account, and nothing appears anywhere.' },
        { command: 'docker compose -f compose.demo.yml up -d', what: 'the command that starts the demo' },
        {
          steps: [
            {
              title: 'Get the set-up code.',
              text: 'Only someone who can read the log can create the first account. The first start downloads Builtiz, so it can take a while. If no code shows, wait a minute and run this again. If you see more than one, use the last.',
              command: 'docker compose -f compose.demo.yml logs api | grep "enter this code"',
              what: 'the command that shows the set-up code',
            },
            {
              title: 'Create your account.',
              text: 'Open `http://localhost:3002/set-up` and enter the code. Choose any email and a password of 10 characters or more. Builtiz sends nothing to that email.',
            },
            {
              title: 'Connect the made-up Bluesky.',
              text: 'Open Social accounts and choose Bluesky. The handle is `demo.bsky.social` and the app password is `abcd-efgh-ijkl-mnop`. Never enter a real password here.',
            },
            { title: 'Post.', text: 'Write something, choose the account and press Post now. Check where it goes, then confirm. Wait until the post says Posted. Its link to Bluesky opens nothing.' },
          ],
        },
        { text: 'Your drafts and posts stay when you stop the demo. The made-up Bluesky forgets everything, so connect its account again after a restart.' },
        { text: 'Keep the demo on your own computer. Never open it to a network.' },
        { text: 'If a step fails, use the commands under "Is it working?" with `compose.demo.yml` as the file.' },
        { text: 'To stop the demo and keep your data:' },
        { command: 'docker compose -f compose.demo.yml down', what: 'the command that stops the demo' },
      ],
    },
    {
      id: 'run-it-for-real',
      title: 'Run it for real',
      readFrom: '921af23bc2de',
      blocks: [
        { text: 'This is a separate copy with its own data. Nothing from the demo is in it.' },
        { command: 'docker compose -f compose.self-host.yml up -d', what: 'the command that starts your copy' },
        { text: 'Get its set-up code:' },
        { command: 'docker compose -f compose.self-host.yml logs api | grep "enter this code"', what: 'the command that shows the set-up code of your copy' },
        { text: 'Open `http://localhost:3001/set-up`, enter the code and create your account. Then connect Bluesky or Mastodon. Other networks need settings first, and the full guide lists them.' },
        { text: 'Keep your password safe. Until you set up email in the settings, Builtiz cannot send you a link to choose a new one.' },
        { text: 'Use `localhost` in the address, not `127.0.0.1`. Builtiz answers only at the address it was given.' },
      ],
    },
    {
      id: 'is-it-working',
      title: 'Is it working?',
      readFrom: 'a4b72c495a5e',
      blocks: [
        { command: 'docker compose -f compose.self-host.yml ps', what: 'the command that lists the parts' },
        { text: '`api`, `postgres` and `web` should say `healthy`, and `worker` should be up. This shows that the parts are running, not that posts can be posted.' },
        { text: 'If something did not start, read the last lines of its log:' },
        { command: 'docker compose -f compose.self-host.yml logs --tail 50', what: 'the command that shows the last lines of the log' },
      ],
    },
    {
      id: 'what-became-of-a-post',
      title: 'What became of a post',
      readFrom: '4d853b99460e',
      blocks: [
        {
          outcomes: [
            { says: 'Posted', means: 'The network has it.', next: 'Nothing.' },
            {
              says: 'Failed',
              means: 'The network refused it, or Builtiz could not send it or find it there.',
              next: 'Read the reason, then schedule it again. If it says the post may still appear, look on the network first.',
            },
            { says: 'Checking', means: 'Builtiz sent it, but no clear answer came back. It may be there.', next: 'Wait. Builtiz asks the network.' },
            { says: 'Checking, and it asks you', means: 'The network could not tell Builtiz.', next: 'Look on the network, then answer whether it is there.' },
          ],
        },
        { warning: 'Never post it again while it says Checking, or that it may still appear. Look on the network first, or it may appear twice.' },
      ],
    },
  ];
}

/** The parts of the guide this page leaves on GitHub. `heading` is the guide's own, so a test can find it. */
export const IN_THE_GUIDE = [
  { heading: 'Settings', label: 'Settings', about: 'Your own port, address, email, networks and images.' },
  { heading: 'Back up', label: 'Back up', about: 'Save the database and the keys. You need both.' },
  { heading: 'Restore', label: 'Restore', about: 'Bring a copy back without posting anything twice.' },
  { heading: 'Update', label: 'Update', about: 'Move to a newer release.' },
  { heading: 'Is it working?', label: 'Check that posts can be posted', about: 'One command that says whether posting is on.' },
  { heading: 'If only the keys are gone', label: 'If the keys are gone', about: 'Save your posts and drafts before you do anything else.' },
] as const;

/** A heading's address on GitHub: lower case, no punctuation, hyphens for spaces. */
export function guideAnchor(heading: string): string {
  return heading.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-');
}

/** The guide as it was in the release a person runs, never the newer one on `dev`. */
export function guideHref({ version }: Pick<PublishedRelease, 'version'>, heading?: string): string {
  return `https://github.com/builtiz/builtiz/blob/v${version}/docs/self-host.md${heading ? `#${guideAnchor(heading)}` : ''}`;
}

export const ISSUES_HREF = 'https://github.com/builtiz/builtiz/issues';

/**
 * Sections where the guide on `dev` already speaks of the next release, while this page and the guide it links to speak
 * of the published one (`after`). Each says why. Publishing the next release fails the test until the page is changed
 * and the entry is taken off.
 */
export const WAITING: readonly { section: string; after: string; why: string }[] = [];
