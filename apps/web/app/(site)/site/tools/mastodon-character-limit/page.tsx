import type { Metadata } from 'next';
import Link from 'next/link';
import { NetworkIcon } from '@/components/network-mark';
import { MastodonLookup } from '@/components/site/mastodon-lookup';
import { EARLY_ACCESS_ID } from '@/components/site/early-access-form';
import { emailListOpen, phaseFrom } from '@/lib/site-claims';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { networkPage } from '@/lib/site-networks';
import { pageMetadata } from '@/lib/site-seo';
import { jsonLd, toolStructuredData } from '@/lib/site-structured-data';
import { dayWords, exampleOf, MASTODON_TOOL_HREF, MASTODON_TOOL_WORDS as WORDS, readListedServers } from '@/lib/site-tools';

/**
 * builtiz.com/tools/mastodon-character-limit (docs/site-guide.md, "Free tool"): look up any Mastodon server's limit,
 * filled in before anyone types with a listed server, beside a list of servers and their limits, each read from the
 * server itself with its date. Then how Mastodon counts a post, questions, and one line on Builtiz. The list comes
 * from the API when the page is drawn, and the page is drawn again every 10 minutes (`LISTED_REDRAW_SECONDS`).
 */
export const revalidate = 600;

export const metadata: Metadata = pageMetadata(MASTODON_TOOL_HREF);

const siteHost = readSiteSettings(process.env).siteHost;

const H2 = 'text-display font-extrabold tracking-[-0.02em] sm:text-heading';
const LEAD = 'text-title leading-7 text-ink-secondary';
const LINK = 'inline-flex min-h-11 items-center font-semibold underline underline-offset-4';

export default async function MastodonCharacterLimitPage() {
  const servers = await readListedServers();
  const example = exampleOf(servers);
  const mastodon = networkPage('mastodon');

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(toolStructuredData(siteOrigin(siteHost), MASTODON_TOOL_HREF)) }} /> : null}
      <article className="pt-8 pb-20 sm:pt-12 lg:pb-28">
        <header className="max-w-[44rem]">
          <p className="flex items-center gap-2 text-body font-semibold text-ink-secondary">
            <NetworkIcon network="mastodon" className="size-5" />
            Mastodon
          </p>
          <h1 className="mt-3 text-hero-phone font-extrabold sm:text-hero">{WORDS.title}</h1>
          <p className={`mt-5 max-w-[36rem] ${LEAD}`}>{WORDS.lead}</p>
        </header>

        <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-10 sm:mt-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:gap-16">
          <MastodonLookup example={example} listed={servers.length > 0} />

          {servers.length > 0 ? (
            <section aria-labelledby="listed">
              <h2 id="listed" className="text-title font-semibold">
                {WORDS.listTitle}
              </h2>
              <table aria-labelledby="listed" className="mt-3 w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-input-edge/50 text-body text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 font-medium">
                      {WORDS.listColumns.server}
                    </th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">
                      {WORDS.listColumns.limit}
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      {WORDS.listColumns.read}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {servers.map((one) => (
                    <tr key={one.server} className="border-b border-input-edge/30">
                      <th scope="row" className="py-2.5 pr-3 text-lead font-semibold [overflow-wrap:anywhere]">
                        {one.server}
                      </th>
                      <td className="py-2.5 pr-3 text-right text-lead">{one.maxCharacters.toLocaleString('en-US')}</td>
                      <td className="py-2.5 text-right text-body whitespace-nowrap text-muted-foreground">
                        {/* The month in short on a phone, so the three columns fit at 320 px. */}
                        <time dateTime={one.readAt}>
                          <span className="sm:hidden">{dayWords(one.readAt, true)}</span>
                          <span className="hidden sm:inline">{dayWords(one.readAt)}</span>
                        </time>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-3 text-body text-muted-foreground">{WORDS.listNote}</p>
            </section>
          ) : null}
        </div>

        <section aria-labelledby="counts" className="mt-16 border-t border-input-edge/30 pt-12 sm:mt-20">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:gap-20">
            <h2 id="counts" className={H2}>
              {WORDS.countsTitle}
            </h2>
            <ul className="flex max-w-[40rem] flex-col gap-3">
              {WORDS.countsLines.map((line) => (
                <li key={line} className={`relative pl-5 ${LEAD} before:absolute before:top-[0.7rem] before:left-0 before:size-1.5 before:rounded-full before:bg-ink-secondary/60`}>
                  {line}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="questions" className="mt-16 border-t border-input-edge/30 pt-12 sm:mt-20">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:gap-20">
            <h2 id="questions" className={H2}>
              {WORDS.questionsTitle}
            </h2>
            <dl className="flex flex-col divide-y divide-input-edge/30">
              {WORDS.questions.map((item) => (
                <div key={item.q} className="py-5 first:pt-0">
                  <dt className="text-title font-semibold">{item.q}</dt>
                  <dd className={`mt-2 max-w-[38rem] ${LEAD}`}>{item.a}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section aria-labelledby="builtiz" className="mt-16 border-t border-input-edge/30 pt-12 sm:mt-20">
          <h2 id="builtiz" className={H2}>
            {WORDS.builtizTitle}
          </h2>
          <p className={`mt-4 max-w-[38rem] ${LEAD}`}>{WORDS.builtizLine}</p>
          <p className="mt-4 flex flex-wrap gap-x-6 text-lead">
            {mastodon ? (
              <Link href={mastodon.href} className={LINK}>
                {WORDS.mastodonPage}
              </Link>
            ) : null}
            {/* The launch list's link, while Home draws its form (the same test as Home's). */}
            {phaseFrom(process.env.SIGNUPS) === 'prelaunch' && emailListOpen() ? (
              <Link href={`/#${EARLY_ACCESS_ID}`} className={LINK}>
                {WORDS.joinList}
              </Link>
            ) : null}
          </p>
        </section>
      </article>
    </>
  );
}
