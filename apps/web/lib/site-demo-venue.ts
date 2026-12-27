import { SAMPLE_POST, type DemoBox } from './site-demo';
import { changeVersion, schedulePosts, type SchedulePost } from './site-demo-schedule';

const VENUE_NETWORKS = ['linkedin', 'discord'] as const;
const OLD_VENUE = 'library steps';
export const NEW_DEMO_VENUE = 'east gate';
type VenueNetwork = (typeof VENUE_NETWORKS)[number];

export type DemoVenueChange = {
  network: VenueNetwork;
  before: string;
  after: string;
};

export function demoVenueChanges(posts: readonly SchedulePost[]): DemoVenueChange[] {
  return VENUE_NETWORKS.flatMap((network) => {
    const post = posts.find((one) => one.network === network);
    if (!post?.sample || !post.text.includes(OLD_VENUE)) return [];
    return [{ network, before: post.text, after: post.text.replace(OLD_VENUE, NEW_DEMO_VENUE) }];
  });
}

/** Apply only to the original photo walk sample. Undo leaves any subsequent manual edits alone. */
export function applyDemoVenueChange(
  box: DemoBox,
  changes: readonly DemoVenueChange[],
  direction: 'apply' | 'undo',
): DemoBox {
  if (box.text !== SAMPLE_POST) return box;
  const original = demoVenueChanges(schedulePosts(SAMPLE_POST, {}));
  const current = schedulePosts(box.text, box.versions);
  let versions = box.versions;
  for (const sample of original) {
    const change = changes.find(({ network }) => network === sample.network);
    if (change?.before !== sample.before || change.after !== sample.after) continue;
    const post = current.find(({ network }) => network === sample.network);
    if (direction === 'apply' && post?.sample && post.text === change.before) {
      versions = changeVersion(versions, change.network, { venue: change });
    }
    if (direction === 'undo' && post?.venue && post.text === change.after) {
      const { [change.network]: _edit, ...rest } = versions;
      versions = rest;
    }
  }
  return versions === box.versions ? box : { ...box, versions };
}
