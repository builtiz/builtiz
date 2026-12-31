import { ArrowDown, ArrowRight, Check, Minus, CalendarClock } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { CLOSED_WORDS, HOSTED_NETWORKS, liveNetworks, phaseFrom } from '@/lib/site-claims';
import { pricingStatus } from '@/lib/site-pricing';
import { PLAN_PRICES_USD, PLANS } from '@/lib/site-prices';
import { photoWalk } from '@/lib/site-demo-schedule';
import { NetworkIcon } from './network-icon';
import { STANDALONE_LINK } from './site-pieces';
import { TEXT_LINK, TextLink } from './text-link';
import styles from './competitor-comparison.module.css';

const REVIEW_DATE = '2026-12-30';
const REVIEW_DATE_LABEL = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(REVIEW_DATE));
const rivals = {
  buffer: {
    name: 'Buffer',
    monthlyPerAccount: 6,
    summary: 'Need Discord or Telegram? Builtiz schedules both. For Instagram or comment replies, consider Buffer.',
    sources: [
      ['Buffer pricing', 'https://buffer.com/pricing'],
      ['Monthly rates', 'https://support.buffer.com/en-us/articles/buffer-pricing-and-features-6pJrOPuzIt'],
      ['Supported networks', 'https://support.buffer.com/articles/connecting-your-channels-to-buffer-HvWLgAJvL9'],
      ['AI assistants', 'https://buffer.com/mcp'],
    ],
  },
  postiz: {
    name: 'Postiz',
    monthlyStandard: 29,
    summary: 'Both schedule community posts. Builtiz offers a free plan for lighter use. Postiz covers more networks, including Instagram.',
    sources: [
      ['Postiz pricing', 'https://postiz.com/pricing'],
      ['Supported networks', 'https://postiz.com/'],
      ['AI assistants', 'https://postiz.com/mcp'],
    ],
  },
} as const;
export type Competitor = keyof typeof rivals;
type Product = 'builtiz' | Competitor;
const keys = Object.keys(rivals) as Competitor[];
const fitByProduct = { builtiz: 'Community updates', buffer: 'Posts and replies', postiz: 'Multi-network campaigns' };
const freeByProduct = {
  builtiz: `${PLANS.free.postsPerMonth} posts a month`, buffer: '10 at once per account', postiz: '7-day trial',
};

function ComparisonNav({ competitor }: { competitor?: Competitor }) {
  return (
    <nav aria-label="Compare schedulers" className={styles.compareNav}>
      {[{ label: 'All three', href: '/compare', current: !competitor },
        ...keys.map(id => ({ label: `vs ${rivals[id].name}`, href: `/compare/${id}`, current: id === competitor })),
      ].map(({ label, href, current }) => (
        <Link key={href} href={href} aria-current={current ? 'page' : undefined}
          className={styles.tab}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

function Status({ available }: { available: boolean }) {
  const Mark = available ? Check : Minus;
  return (
    <span className={available ? styles.yes : styles.no}>
      <Mark aria-hidden="true" className={available ? 'size-4 text-scheduled-foreground' : 'size-4 text-ink-secondary'} />
      {available ? 'Yes' : 'No'}
    </span>
  );
}

type Row = { label: string; mark?: ReactNode; values: Record<Product, string | boolean> };
function rows(): Row[] {
  const networks = [
    ['discord', 'Discord', false],
    ['telegram', 'Telegram', false],
    ['linkedin', 'LinkedIn profiles', true],
    ['bluesky', 'Bluesky', true],
    ['mastodon', 'Mastodon', true],
    ['instagram', 'Instagram Business', true],
  ] as const;
  return [
    { label: 'Best fit', values: fitByProduct },
    { label: 'Free plan or trial', values: freeByProduct },
    { label: 'Accounts included', values: {
      builtiz: `${PLANS.free.socialAccountsPerNetwork} per eligible network`, buffer: '3 on Free', postiz: '5 on Standard',
    } },
    { label: 'First paid plan · USD per month', values: {
      builtiz: `$${PLAN_PRICES_USD.builder.month} for Builder`, buffer: `$${rivals.buffer.monthlyPerAccount} per account¹`, postiz: `$${rivals.postiz.monthlyStandard} for Standard`,
    } },
    ...networks.map(([network, label, buffer]) => ({
      label, mark: <NetworkIcon network={network} className="size-5 shrink-0" />,
      values: { builtiz: HOSTED_NETWORKS[network] === 'live', buffer, postiz: true },
    })),
    { label: 'X', mark: <NetworkIcon network="x" className="size-5 shrink-0" />,
      values: { builtiz: HOSTED_NETWORKS.x === 'live' ? 'Paid only' : false, buffer: true, postiz: true } },
    { label: 'AI assistant connections', values: { builtiz: true, buffer: true, postiz: true } },
  ];
}

function ProductSnapshot({ competitors }: { competitors: Competitor[] }) {
  return (
    <div className={styles.snapshot}>
      <Image className={styles.puffin} src="/brand/story/puffin.webp" alt="" width={960} height={960} unoptimized />
      <div className={styles.snapshotCards}>
        <p className={styles.snapshotLabel}>Free plan or trial</p>
        {(['builtiz', ...competitors] as Product[]).map(key => (
          <div className={styles.snapshotCard} data-product={key} key={key}>
            <div className={styles.productName}>
              {key === 'builtiz' ? <Image src="/brand/icon.svg" alt="" width={28} height={28} unoptimized /> : null}
              {key === 'builtiz' ? 'Builtiz' : rivals[key].name}
            </div>
            <strong>{freeByProduct[key]}</strong>
            <small>{fitByProduct[key]}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

function ComparisonTable({ competitors }: { competitors: Competitor[] }) {
  const products: Product[] = ['builtiz', ...competitors];
  const differencesOnly = 'group-has-[:checked]:hidden';
  return (
    <section aria-labelledby="difference" className={`group ${styles.compareSection}`}>
      <div className={styles.tableIntro}>
        <div>
          <h2 id="difference">At a glance</h2>
          <p>Plans, networks and assistant connections</p>
        </div>
        <label className={styles.filter}>
          <input type="checkbox" className="size-5 shrink-0 accent-foreground" aria-controls="features" />
          Differences only
        </label>
      </div>
      <div className={styles.tableFrame}>
        <table id="features" className={styles.table}>
          <caption className="sr-only">Hosted plans, supported networks and assistant connections</caption>
          <thead>
            <tr>
              <th scope="col" className="hidden text-left md:table-cell">Feature</th>
              {products.map(key => (
                <th key={key} scope="col" data-product={key}>
                  <div className={styles.columnName}>
                    {key === 'builtiz' ? <Image src="/brand/icon.svg" alt="" width={24} height={24} unoptimized /> : null}
                    {key === 'builtiz' ? 'Builtiz' : rivals[key].name}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          {rows().map(({ label, mark, values }) => {
            const same = products.every(key => values[key] === values.builtiz);
            const title = <span className="inline-flex items-center gap-2">{mark}{label}</span>;
            return (
              <tbody key={label} className={same ? differencesOnly : undefined}>
                <tr className="md:hidden">
                  <th scope="rowgroup" colSpan={products.length} className={styles.rowGroup}>{title}</th>
                </tr>
                <tr>
                  <th scope="row" className="hidden text-left md:table-cell">{title}</th>
                  {products.map(key => (
                    <td key={key} data-product={key}>
                      {typeof values[key] === 'boolean' ? <Status available={values[key]} /> : values[key]}
                    </td>
                  ))}
                </tr>
              </tbody>
            );
          })}
        </table>
      </div>
    </section>
  );
}

/** Apply the sourced comparison to concrete account choices. No plan here is an acquisition link. */
function DecisionGuide({ competitors }: { competitors: Competitor[] }) {
  const communityAvailable = HOSTED_NETWORKS.linkedin === 'live' && HOSTED_NETWORKS.discord === 'live';
  const sharedAccounts = (['bluesky', 'mastodon', 'linkedin'] as const).every(network => HOSTED_NETWORKS[network] === 'live');
  const communityAccounts = (['discord', 'telegram', 'bluesky', 'mastodon'] as const).every(network => HOSTED_NETWORKS[network] === 'live');
  const detail = competitors.length === 1;
  const builderAccountLimit = PLANS.builder.socialAccountsPerNetwork;
  const builderRate = PLAN_PRICES_USD.builder.month;
  const instagramStatus = HOSTED_NETWORKS.instagram;
  return (
    <section aria-labelledby="decide" className={styles.decision}>
      <div className={styles.wrap}>
        <div className={styles.sectionHeading}>
          <h2 id="decide">Which fits your work?</h2>
          <p>Start with the accounts you use and how often you post. These examples use listed monthly rates in US dollars, before tax.</p>
        </div>
        <div className={styles.decisionCards}>
          {competitors.includes('buffer') && communityAvailable ? (
            <article className={styles.decisionCard}>
              <div className={styles.decisionMark}><NetworkIcon network="linkedin" className="size-7" /><NetworkIcon network="discord" className="size-7" /></div>
              <h3>Reach guests and members</h3>
              <p>Builtiz lets you share a public LinkedIn invitation and separate instructions in Discord. Discord is outside Buffer’s supported networks.</p>
              <p>Want to post on fewer public accounts and manage comment replies? Buffer may suit you.</p>
              <a className={STANDALONE_LINK} href="#sample">See both example posts <ArrowDown aria-hidden="true" className="ml-1 size-4" /></a>
            </article>
          ) : null}
          {detail && competitors.includes('buffer') && sharedAccounts && builderAccountLimit >= 2 ? (
            <article className={styles.decisionCard}>
              <div className={styles.decisionMark}><NetworkIcon network="bluesky" className="size-7" /><NetworkIcon network="mastodon" className="size-7" /><NetworkIcon network="linkedin" className="size-7" /></div>
              <h3>Five shared accounts</h3>
              <p>Two Bluesky accounts, two Mastodon accounts and a personal LinkedIn profile fit Builder’s account limit.</p>
              <div className={styles.pricePair}>
                <div><span>Builtiz Builder</span><strong>${builderRate}</strong><small>per month</small></div>
                <div><span>Buffer Essentials</span><strong>${5 * rivals.buffer.monthlyPerAccount}</strong><small>5 × ${rivals.buffer.monthlyPerAccount}/month¹</small></div>
              </div>
              <p className={styles.decisionNote}>Buffer Free includes three accounts and ten scheduled posts waiting on each. Builtiz Free counts each destination per month.</p>
              <Link className={STANDALONE_LINK} href="/pricing#plan-fit">Estimate your own accounts <ArrowRight aria-hidden="true" className="ml-1 size-4" /></Link>
            </article>
          ) : null}
          {competitors.includes('postiz') ? (
            <article className={styles.decisionCard}>
              <div className={styles.decisionMark}><Image src="/brand/story/calendar.svg" alt="" width={64} height={64} unoptimized /></div>
              <h3>Posting a few times a month</h3>
              <p>Four monthly updates to two eligible accounts use eight posts. That fits within Builtiz Free’s {PLANS.free.postsPerMonth}-post limit.</p>
              <div className={styles.pricePair}>
                <div><span>Builtiz</span><strong>Free</strong><small>limit each month</small></div>
                <div><span>Postiz</span><strong>7-day</strong><small>free trial</small></div>
              </div>
              <p className={styles.decisionNote}>If you need a wider mix of networks today, Postiz may suit you.</p>
              {communityAvailable ? <a className={STANDALONE_LINK} href="#sample">See both example posts <ArrowDown aria-hidden="true" className="ml-1 size-4" /></a> : <Link className={STANDALONE_LINK} href="/pricing#plan-fit">Estimate your posting</Link>}
            </article>
          ) : null}
          {detail && competitors.includes('postiz') && communityAccounts && builderAccountLimit >= 2 ? (
            <article className={styles.decisionCard}>
              <div className={styles.decisionMark}><NetworkIcon network="discord" className="size-7" /><NetworkIcon network="telegram" className="size-7" /><NetworkIcon network="bluesky" className="size-7" /><NetworkIcon network="mastodon" className="size-7" /></div>
              <h3>Six community accounts</h3>
              <p>Two Discord accounts, two Telegram accounts, Bluesky and Mastodon fit the account limit on Builder.</p>
              <div className={styles.pricePair}>
                <div><span>Builtiz Builder</span><strong>6 fit</strong><small>${builderRate}/month</small></div>
                <div><span>Postiz Standard</span><strong>5 max</strong><small>${rivals.postiz.monthlyStandard}/month</small></div>
              </div>
              <p className={styles.decisionNote}>Postiz Standard has room for five accounts. Check Postiz’s other plans if you need six or more.</p>
              <Link className={STANDALONE_LINK} href="/pricing#plan-fit">Estimate your own accounts <ArrowRight aria-hidden="true" className="ml-1 size-4" /></Link>
            </article>
          ) : null}
          {instagramStatus === 'review' ? (
            <article className={styles.decisionCard}>
              <div className={styles.decisionMark}><NetworkIcon network="instagram" className="size-8" /></div>
              <h3>Instagram is essential</h3>
              <p>{competitors.length > 1 ? 'Buffer and Postiz support Instagram Business.' : `${rivals[competitors[0]!].name} supports Instagram Business.`} Builtiz is still restricted to its test accounts.</p>
              <Link className={STANDALONE_LINK} href="/networks/instagram">Check Builtiz’s Instagram preview <ArrowRight aria-hidden="true" className="ml-1 size-4" /></Link>
            </article>
          ) : null}
        </div>
        <p className={styles.decisionNote}>Rates and account caps are from the hosted plans checked on {REVIEW_DATE_LABEL}. <a className={TEXT_LINK} href="#comparison-sources">Check the sources</a>.</p>
      </div>
    </section>
  );
}

function Example() {
  if (HOSTED_NETWORKS.linkedin !== 'live' || HOSTED_NETWORKS.discord !== 'live') return null;
  const monthly = 4 * 2;
  return (
    <section aria-labelledby="sample" className={styles.example}>
      <div className={styles.wrap}>
        <div className={styles.sectionHeading}>
          <h2 id="sample">One event, two different posts</h2>
          <p>See how the same update changes for guests and crew.</p>
        </div>
        <div className={styles.exampleGrid}>
          <div className={styles.event}>
            <Image src="/brand/story/draft.svg" alt="" width={76} height={76} unoptimized />
            <strong>Saturday’s free photo walk</strong>
            <span>Invite guests and share instructions with crew.</span>
            <span className={styles.connector} aria-hidden="true">↗<br/>↘</span>
          </div>
          <div className={styles.examplePosts}>
            {(['linkedin', 'discord'] as const).map(network => (
              <article key={network} className={styles.examplePost}>
                <h3>
                  <NetworkIcon network={network} className="size-6 shrink-0" />
                  {network === 'linkedin' ? 'LinkedIn · Guests' : 'Discord · Crew'}
                </h3>
                <p>{photoWalk[network]}</p>
              </article>
            ))}
          </div>
        </div>
        <div className={styles.count}>
          <p>4 updates a month × 2 accounts = <strong>{monthly} posts</strong>. {monthly <= (PLANS.free.postsPerMonth ?? Infinity) ? 'That fits Builtiz Free.' : null}</p>
          <Link className={STANDALONE_LINK} href="/pricing?first=linkedin&second=discord#plan-fit">Check this plan <ArrowRight aria-hidden="true" className="ml-2 size-4" /></Link>
        </div>
        <div className={styles.demoAction}>
          <Link href="/tour#demo" className={styles.action}>Try the connected walkthrough <ArrowRight aria-hidden="true" className="size-5" /></Link>
          <p>Review a draft, choose a time and check the sample delivery result.</p>
        </div>
      </div>
    </section>
  );
}

function Comparison({ competitor }: { competitor?: Competitor }) {
  const competitors = competitor ? [competitor] : keys;
  const selected = competitor ? rivals[competitor] : null;
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  const paidClosed = pricingStatus() !== 'open';
  return (
    <article className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.wrap}>
          <ComparisonNav {...(competitor ? { competitor } : {})} />
          <div className={styles.heroGrid}>
            <div className={styles.heroCopy}>
              <h1>{selected ? `Builtiz vs ${selected.name}` : 'Compare social media schedulers'}</h1>
              <p className={styles.summary}>{selected?.summary ?? 'Compare free limits, monthly prices and supported networks.'}</p>
              <div className={styles.actions}>
                <Link href="/#examples" className={styles.action}>
                  <CalendarClock aria-hidden="true" className="size-5" /> Try a sample schedule
                </Link>
                <Link href="/pricing#plan-fit" className={STANDALONE_LINK}>Check my plan <ArrowRight aria-hidden="true" className="ml-1 size-4" /></Link>
              </div>
              <p className={styles.availability}>No account needed for the sample. Nothing will be posted.</p>
              {prelaunch || paidClosed ? <p className={styles.availability}>{prelaunch ? CLOSED_WORDS : null} {paidClosed ? 'Paid plans aren’t available yet.' : null}</p> : null}
            </div>
            <ProductSnapshot competitors={competitors} />
          </div>
          <nav className={styles.jumps} aria-label="On this page">
            <a href="#decide">Which fits your work?</a>
            <a href="#difference">Compare features <ArrowDown className="size-4" aria-hidden="true" /></a>
            {HOSTED_NETWORKS.linkedin === 'live' && HOSTED_NETWORKS.discord === 'live' ? <a href="#sample">Example posts</a> : null}
            <a href="#check">Before you switch</a>
          </nav>
        </div>
      </header>
      <DecisionGuide competitors={competitors} />
      <div className={styles.wrap}>
        <ComparisonTable competitors={competitors} />
        <div className={styles.notes}>
          {competitors.includes('buffer') ? <p>¹ The Buffer Essentials rate applies to the first 10 accounts. On Free, you can schedule another post as soon as Buffer posts one.</p> : null}
          <p>Builtiz Free includes {PLANS.free.postsPerMonth} posts a month. Each destination counts once. {HOSTED_NETWORKS.x === 'live' ? 'X requires a paid plan and has separate limits.' : null}</p>
          <p>Hosted plans only. Prices are before tax. Competitor information checked <time dateTime={REVIEW_DATE}>{REVIEW_DATE_LABEL}</time>.</p>
        </div>
      </div>
      <Example />
      <section aria-labelledby="check" className={styles.switchSection}>
        <div className={styles.wrap}>
          <div className={styles.sectionHeading}>
            <h2 id="check">Before you switch</h2>
          </div>
          <div className={styles.switchCards}>
            <div className={styles.switchCard}>
              <Image src="/brand/story/groups.svg" alt="" width={100} height={100} unoptimized />
              <h3>Can I use my accounts?</h3>
              <p>Builtiz supports personal LinkedIn profiles. <TextLink href="/networks">Check account requirements</TextLink>.</p>
              <div className={styles.networks}>
                {liveNetworks().map(({network, name}) => (
                  <Link key={network} className={styles.network} href={`/networks/${network}`}>
                    <NetworkIcon network={network} className="size-4 shrink-0" />{name}
                  </Link>
                ))}
              </div>
            </div>
            <div className={styles.switchCard}>
              <Image src="/brand/story/calendar.svg" alt="" width={100} height={100} unoptimized />
              <h3>What happens to my scheduled posts?</h3>
              <p>Keep your current schedule in place while you try a draft in Builtiz.</p>
              <ol className={styles.switchSteps}>
                <li>Try one draft and review each destination.</li>
                <li>Check the last scheduled date on each account in your old tool.</li>
                <li>Choose the next date here, checking for overlap before scheduling.</li>
              </ol>
              <Link className={STANDALONE_LINK} href="/tour#demo">See draft and delivery review <ArrowRight aria-hidden="true" className="ml-1 size-4" /></Link>
            </div>
            <div className={styles.switchCard}>
              <Image src="/brand/story/approval.svg" alt="" width={100} height={100} unoptimized />
              <h3>Who approves AI drafts?</h3>
              <p>In Builtiz, start with “Drafts only” and review each draft yourself. If you allow scheduling, your assistant can post to the accounts you choose. Builtiz cannot check what you agreed to in chat. <TextLink href="/assistants">See assistant guides</TextLink>.</p>
            </div>
          </div>
          <details className={styles.sources} id="comparison-sources">
            <summary>Check the sources</summary>
            {competitors.map(key => <div key={key} className={styles.sourceGroup} role="group" aria-label={rivals[key].name}>
              <strong>{rivals[key].name}</strong>
              <div className="flex flex-wrap gap-x-5">
                {rivals[key].sources.map(([label, href]) => <a className={`${TEXT_LINK} inline-flex min-h-11 items-center text-body`} key={href} href={href}>{label}</a>)}
              </div>
            </div>)}
          </details>
        </div>
      </section>
      <section className={styles.close}>
        <div className={`${styles.wrap} ${styles.closeGrid}`}>
          <Image src="/brand/story/signup.webp" alt="" width={960} height={640} unoptimized />
          <div>
            <h2>See how Builtiz works</h2>
            <div className={styles.actions}>
              <Link href="/tour" className={styles.action}>Tour Builtiz <ArrowRight aria-hidden="true" className="size-4" /></Link>
              <Link href="/pricing" className={STANDALONE_LINK}>See all Builtiz plans</Link>
            </div>
            <div className={styles.otherComparisons}>
              {keys.filter(key => key !== competitor).map(key => <Link key={key} className={STANDALONE_LINK} href={`/compare/${key}`}>Compare with {rivals[key].name}</Link>)}
            </div>
          </div>
        </div>
      </section>
    </article>
  );
}

export function ComparisonDirectory() {
  return <Comparison />;
}

export function CompetitorComparison({ competitor }: { competitor: Competitor }) {
  return <Comparison competitor={competitor} />;
}
