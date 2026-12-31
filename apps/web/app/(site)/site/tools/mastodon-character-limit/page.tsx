import { MastodonWorkedExample } from '@/components/site/tool-worked-examples';
import type { Metadata } from 'next';
import { RelatedTools, ToolIntro, ToolNetworkStrip } from '@/components/site/checker-page';
import { MastodonLookup } from '@/components/site/mastodon-lookup';
import { Question, Questions } from '@/components/site/questions';
import { Bullets, H2_REFERENCE as H2, LEAD } from '@/components/site/site-pieces';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { pageMetadata } from '@/lib/site-map';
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


export default async function MastodonCharacterLimitPage() {
  const servers = await readListedServers();
  const example = exampleOf(servers);

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(toolStructuredData(siteOrigin(siteHost), MASTODON_TOOL_HREF)) }} /> : null}
      <article className="pt-4 pb-20 sm:pt-6 lg:pb-28">
        <ToolIntro kind="mastodon" title={WORDS.title} lead={WORDS.lead} marks={
          <ToolNetworkStrip networks={['mastodon', 'bluesky']} label="Look up Mastodon, compare with Bluesky" />
        } />

        <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-10 sm:mt-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:gap-16">
          <div className="min-w-0"><MastodonLookup example={example} listed={servers.length > 0} /></div>

          {servers.length > 0 ? (
            <section aria-labelledby="listed" className="min-w-0 rounded-panel border border-input-edge/20 bg-card p-4 shadow-card sm:p-6">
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
                      {/* No `tabular-nums`: a limit has a comma ("11,000"), which it would widen (apps/web/DESIGN.md, the
                          Digits Alone Rule); right alignment keeps the column. */}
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

      <MastodonWorkedExample />

        <section aria-labelledby="counts" className="mt-16 rounded-panel border border-input-edge/20 bg-card p-5 shadow-card sm:mt-20 sm:p-8">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:gap-20">
            <h2 id="counts" className={H2}>
              {WORDS.countsTitle}
            </h2>
            <Bullets lines={WORDS.countsLines} className="max-w-[40rem]" />
          </div>
        </section>

        <section aria-labelledby="questions" className="mt-16 border-t border-input-edge/30 pt-12 sm:mt-20">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:gap-20">
            <h2 id="questions" className={H2}>
              {WORDS.questionsTitle}
            </h2>
            <Questions flush>
              {WORDS.questions.map((item) => (
                <Question key={item.q} q={item.q}>
                  {item.a}
                </Question>
              ))}
            </Questions>
          </div>
        </section>

        <section aria-labelledby="builtiz" className="mt-16 border-t border-input-edge/30 pt-12 sm:mt-20">
          <h2 id="builtiz" className={H2}>
            {WORDS.builtizTitle}
          </h2>
          <p className={`mt-4 max-w-[38rem] ${LEAD}`}>{WORDS.builtizLine}</p>
        </section>
        <RelatedTools current="mastodon" />
      </article>
    </>
  );
}
