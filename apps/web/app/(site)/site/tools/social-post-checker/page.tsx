import type { Metadata } from 'next';
import { RULES } from '@builtiz/connectors/rules';
import { PostChecker } from '@/components/site/post-checker';
import { NetworkIcon } from '@/components/network-mark';
import { H2_REFERENCE as H2, LEAD } from '@/components/site/site-pieces';
import { TextLink } from '@/components/site/text-link';
import { CHECK_NETWORKS } from '@/lib/post-checker';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { pricingStatus } from '@/lib/site-pricing';
import { pageMetadata } from '@/lib/site-map';
import { jsonLd, toolStructuredData } from '@/lib/site-structured-data';

const href = '/tools/social-post-checker';
export const metadata: Metadata = pageMetadata(href);
const { siteHost } = readSiteSettings(process.env);

export default function SocialPostCheckerPage() {
  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(toolStructuredData(siteOrigin(siteHost), href)) }} /> : null}
      <article className="pt-8 pb-20 sm:pt-12 lg:pb-28">
        <header className="max-w-[46rem]">
          <h1 className="text-hero-phone sm:text-hero">Social media character counter</h1>
          <p className={`mt-4 max-w-[42rem] ${LEAD}`}>Check one post against two network limits. Edit separate versions and copy each when it fits.</p>
          <p className="mt-3 text-lead font-medium text-ink-secondary">Free to use. No sign-in needed.</p>
        </header>

        <PostChecker paidAvailable={pricingStatus() === 'open'} />

        <section aria-labelledby="standard-limits" className="mt-16 grid gap-6 border-t border-input-edge/30 pt-12 sm:mt-20 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:gap-16">
          <div>
            <h2 id="standard-limits" className={H2}>How long can a post be?</h2>
            <p className={`mt-4 ${LEAD}`}>These are the standard text-only limits Builtiz uses. Limits can vary by account and when you add a photo.</p>
          </div>
          <div>
            <table aria-labelledby="standard-limits" className="w-full border-collapse text-left">
              <thead className="text-body text-muted-foreground">
                <tr className="border-b border-input-edge/50">
                  <th scope="col" className="py-2 font-medium">Network</th>
                  <th scope="col" className="py-2 text-right font-medium">Characters</th>
                </tr>
              </thead>
              <tbody>
                {CHECK_NETWORKS.map((network) => (
                  <tr key={network} className="border-b border-input-edge/30">
                    <th scope="row" className="py-3 font-medium">
                      <span className="flex items-center gap-2"><NetworkIcon network={network} className="size-5" /><TextLink href={`/networks/${network}`}>{RULES[network].name}</TextLink></span>
                    </th>
                    <td className="py-3 text-right text-title">{RULES[network].text.max.toLocaleString('en-US')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-body text-muted-foreground">For Mastodon, <TextLink href="/tools/mastodon-character-limit">look up your Mastodon limit</TextLink>.</p>
          </div>
        </section>

        <section aria-labelledby="counting-rules" className="mt-16 grid gap-6 border-t border-input-edge/30 pt-12 sm:mt-20 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:gap-16">
          <h2 id="counting-rules" className={H2}>Why do character counts differ?</h2>
          <div className="max-w-[39rem] space-y-4 text-title leading-7 text-ink-secondary">
            <p>X counts links as 23 characters and Mastodon has its own rules for links and mentions.</p>
            <p>Bluesky counts an emoji as one visible character. It also limits the size of a post in bytes.</p>
            <p>Other networks can count the parts of an emoji separately. This tool follows the counting rules in Builtiz.</p>
            <p>Adding a link or photo? <TextLink href="/tools/social-link-checker">Check how the URL counts</TextLink> or <TextLink href="/tools/social-image-checker">check your photo and description</TextLink>.</p>
          </div>
        </section>

        <section aria-labelledby="post-next" className="mt-16 border-t border-input-edge/30 pt-12 sm:mt-20">
          <h2 id="post-next" className={H2}>From comparison to posting</h2>
          <p className={`mt-4 max-w-[42rem] ${LEAD}`}>Builtiz helps you adapt one draft for each network, choose accounts and schedule posts. <TextLink href="/#write">Try the interactive posting demo.</TextLink></p>
        </section>
      </article>
    </>
  );
}
