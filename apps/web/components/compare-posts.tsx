import type { PostSummary } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { Columns2 } from 'lucide-react';
import { useState } from 'react';
import { comparisonOptions, countValues, metrics, replySummary, type CountNetwork } from '../lib/compare-posts';
import { ApiRefusal, readEngagement } from '../lib/posts-api';
import { theSession } from '../lib/session-store';
import { shownName } from '../lib/shown-name';
import { NetworkIcon } from './network-mark';
import { Button } from './ui/button';
import { NativeSelect } from './ui/native-select';
import { FollowUp } from './follow-up';

const note = 'text-sm text-ink-secondary';
type Pair = [PostSummary, PostSummary];

async function readCounts(post: PostSummary, network: CountNetwork, owner: string) {
  try {
    const result = await readEngagement(post.id, owner);
    const values = countValues(network, result);
    if (values) return { values, message: '' };
    return { values: null, message: 'Counts unavailable.' };
  } catch (error) {
    return { values: null, message: error instanceof ApiRefusal && error.status === 429
      ? 'Wait a minute before checking again.' : 'Couldn’t load counts. Try again later.' };
  }
}

type Counts = Awaited<ReturnType<typeof readCounts>>;

// Each selected pair mounts a new result. A delayed response cannot fill a different table.
function PairCounts({ pair, network, owner }: { pair: Pair; network: CountNetwork; owner: string }) {
  const [result, setResult] = useState<[Counts, Counts] | 'loading' | null>(null);
  async function check() {
    if (result === 'loading' || !theSession().stillSignedInAs(owner)) return;
    setResult('loading');
    const answers = await Promise.all([readCounts(pair[0], network, owner), readCounts(pair[1], network, owner)]);
    if (theSession().stillSignedInAs(owner)) setResult(answers);
  }
  const rows = result && result !== 'loading' ? result : null;
  const replies = metrics[network].indexOf('Replies');
  const summary = rows && replySummary(rows[0].values?.[replies] ?? null, rows[1].values?.[replies] ?? null);
  const partial = rows?.some(({ values }) => !values || values.includes(null));
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" disabled={result === 'loading'} onClick={check}>
          {result === 'loading' ? 'Checking…' : 'Check counts'}
        </Button>
        <p className={note}>{network === 'mastodon' ? 'Current counts from your Mastodon address.' : 'Current totals on Bluesky.'} Older posts have had more time.</p>
      </div>
      <div role="status" className="flex flex-wrap justify-between gap-1 text-sm empty:hidden">
        {summary ? <p className="font-semibold">{summary}</p> : rows && <span className="sr-only">Comparison updated.</span>}
        {partial && rows?.some(({ values }) => values) && <p className={note}>A dash means the count is unavailable.</p>}
        {rows?.map(({ message }, i) => message && <p key={i}>{i ? 'Second post' : 'First post'} · {message}</p>)}
      </div>
      {rows?.some(({ values }) => values) &&
        <table aria-label="Post comparison" className="w-full table-fixed text-sm tabular-nums [overflow-wrap:anywhere]">
          <thead><tr className="text-left text-ink-secondary">
            <th scope="col" className="w-2/5 pb-2 font-medium">Metric</th>
            <th scope="col" className="pb-2 text-center font-medium">First post</th>
            <th scope="col" className="pb-2 text-center font-medium">Second post</th>
          </tr></thead>
          <tbody>{metrics[network].map((name, index) => (
            <tr key={name} className="border-t border-border">
              <th scope="row" className="py-2 pr-1 text-left font-medium">{name}</th>
              {rows.map(({ values }, i) => {
                const count = values?.[index];
                const other = rows[1 - i]?.values?.[index];
                const higher = count != null && other != null && count > other;
                return <td key={i} className="py-1 text-center font-semibold">
                  <span className={higher ? 'block rounded-md bg-posted py-1 text-posted-foreground' : undefined}>
                    {count == null ? <><span aria-hidden>—</span><span className="sr-only">Unavailable</span></> : count.toLocaleString('en-US')}
                  </span>
                </td>;
              })}
            </tr>
          ))}</tbody>
        </table>}
    </>
  );
}

function PickPosts({ options, network, owner, zone }: {
  options: PostSummary[]; network: CountNetwork; owner: string; zone: string;
}) {
  const [first, setFirst] = useState(options[0]!);
  const [secondId, setSecondId] = useState('');
  const account = first.socialAccount!;
  const several = options.some((row) => row.socialAccount!.id !== account.id);
  const matches = options.filter((post) => post.socialAccount!.id === account.id && post.id !== first.id);
  const second = matches.find((post) => post.id === secondId) ?? matches[0]!;
  const pair: Pair = [first, second];
  const when = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const stamp = (post: PostSummary) => when.format(new Date(post.postedAt!));
  return (
    <div className="mt-4 grid min-w-0 gap-3 [overflow-wrap:anywhere]">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <NetworkIcon network={network} className="size-4" />{shownName(account)}
      </div>
      <div className="grid min-w-0 gap-3 md:grid-cols-2">
        {pair.map((post, i) => (
          <div key={i} className="grid min-w-0 content-start gap-2 rounded-lg bg-background p-3 text-sm">
            <label className="grid min-w-0 grid-cols-1 gap-1 font-medium">{i ? 'Second post' : 'First post'}
              <NativeSelect value={post.id} onChange={(event) => {
                const id = event.target.value;
                if (i) setSecondId(id);
                else {
                  const chosen = options.find((row) => row.id === id)!;
                  setFirst(chosen);
                  setSecondId(chosen.socialAccount!.id !== account.id ? '' : id === second.id ? first.id : second.id);
                }
              }}>
                {(i ? matches : options).map((row) => <option key={row.id} value={row.id}>
                  {!i && several && shownName(row.socialAccount!) + ' · '}{stamp(row)} · {row.title || row.excerpt || 'Media post'}
                </option>)}
              </NativeSelect>
            </label>
            <p>{post.excerpt || post.title || 'Media post'}</p>
            <div className="flex justify-start">
              <FollowUp key={post.id} draftId={post.draftId} deliveryIds={[post.id]} owner={owner} title={i ? 'second post' : 'first post'} />
            </div>
          </div>
        ))}
      </div>
      <PairCounts key={JSON.stringify([first.id, second.id])} pair={pair} network={network} owner={owner} />
    </div>
  );
}

export function ComparePosts({ posts, network, owner, zone }: {
  posts: PostSummary[]; network: string; owner: string; zone: string;
}) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<CountNetwork | null>(null);
  const choices = (['bluesky', 'mastodon'] as const).filter((entry) =>
    (!network || network === entry) && comparisonOptions(posts, entry).length > 0);
  const chosen = pick && choices.includes(pick) ? pick : choices[0];
  if (!chosen) return null;
  const options = comparisonOptions(posts, chosen);
  return (
    <section className="min-w-0 rounded-xl bg-card p-4 shadow-card md:p-5" aria-label="Compare two posts">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Which post got more replies?</h2>
          <p className={note}>Compare two posts from the same account.</p>
        </div>
        <Button variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Columns2 aria-hidden />{open ? 'Close comparison' : 'Compare posts'}
        </Button>
      </div>
      {open && <>
        {choices.length > 1 && <label className="mt-3 grid max-w-xs gap-1 text-sm font-medium">Compare on
          <NativeSelect value={chosen} onChange={(event) => setPick(event.target.value as CountNetwork)}>
            {choices.map((entry) => <option key={entry} value={entry}>{RULES[entry].name}</option>)}
          </NativeSelect>
        </label>}
        <PickPosts key={chosen} options={options} network={chosen} owner={owner} zone={zone} />
      </>}
    </section>
  );
}
