import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { ToolArt, toolDetails, type ToolKind } from './tool-art';
import styles from './tools-story.module.css';
import { siteMap } from '@/lib/site-map';
import { RULES, type Network } from '@builtiz/connectors/rules';
import { NetworkIcon } from './network-icon';
import { LINK_CHECK_NETWORKS } from '@/lib/link-checker';
import { PHOTO_NETWORKS } from '@/lib/photo-checker';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { jsonLd, toolStructuredData } from '@/lib/site-structured-data';
import { H2_REFERENCE, LEAD } from './site-pieces';
import { ImageWorkedExample, LinkWorkedExample } from './tool-worked-examples';

const { siteHost } = readSiteSettings(process.env);

/** The icons name the networks checked here. They do not imply posting or account access. */
export function ToolNetworkStrip({ networks, label }: { networks: readonly Network[]; label: string }) {
  return (
    <div className={`flex min-w-0 flex-col gap-2 lg:items-end ${styles.networkStrip}`}>
      <p className="text-body font-semibold text-ink-secondary">{label}</p>
      <ul className="flex max-w-full flex-wrap gap-1.5 lg:justify-end">
        {networks.map(network => (
          <li key={network} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-input-edge/25 bg-card px-2.5 text-body font-semibold">
            <NetworkIcon network={network} className="size-4 shrink-0" />
            {RULES[network].name}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ToolIntro({ title, lead, label = 'Free tool', children, marks, kind }: {
  title: string;
  lead: string;
  label?: string;
  children?: ReactNode;
  marks?: ReactNode;
  kind?: ToolKind;
}) {
  if (kind) {
    const Icon = toolDetails[kind].icon;
    return (
      <header className={styles.hero} data-tool-kind={kind}>
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-body font-semibold text-ink-secondary">
            <span className={styles.toolIcon}><Icon aria-hidden="true" size={20} /></span>{label}
          </p>
          <h1 className="mt-3 text-balance">{title}</h1>
          <p className={`mt-4 ${styles.lead}`}>{lead}</p>
          {children}
        </div>
        <div className={styles.heroVisual}>
          <ToolArt kind={kind} />
          {marks}
        </div>
      </header>
    );
  }
  return (
    <header className={marks ? 'grid items-end gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,0.7fr)] lg:gap-12' : 'max-w-[46rem]'}>
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-body font-semibold text-ink-secondary"><span aria-hidden="true" className="h-0.5 w-5 shrink-0 rounded-full bg-scheduled-foreground" />{label}</p>
        <h1 className="mt-2 text-hero-phone text-balance sm:text-hero">{title}</h1>
        <p className={`mt-3 max-w-[43rem] ${LEAD}`}>{lead}</p>
        {children}
      </div>
      {marks}
    </header>
  );
}

export function RelatedTools({ current }: { current: ToolKind }) {
  const shown = new Set(siteMap().filter(page => page.group === 'tools').map(page => page.href));
  const related = Object.entries(toolDetails).filter(([kind, entry]) => kind !== current && shown.has(entry.href));
  return (
    <nav aria-labelledby="related-tools" className={styles.related}>
      <h2 id="related-tools">Keep working on your posts</h2>
      <ul className={styles.toolGrid}>
        {related.map(([kind, { href, title, description, icon: Icon }]) => (
          <li key={kind} className="min-w-0">
            <Link href={href} className={styles.toolLink}>
              <span className={styles.toolIcon}><Icon aria-hidden="true" size={22} /></span>
              <span><strong>{title}</strong><small>{description}</small></span>
              <ArrowRight aria-hidden="true" size={16} />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function CheckerPage({ href, title, lead, children, questions }: {
  href: '/tools/social-image-checker' | '/tools/social-link-checker';
  title: string;
  lead: string;
  children: ReactNode;
  questions: readonly { question: string; answer: ReactNode }[];
}) {
  const kind = href === '/tools/social-image-checker' ? 'image' : 'link';
  return (
    <article className="min-w-0 pt-4 pb-20 sm:pt-6 lg:pb-28">
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(toolStructuredData(siteOrigin(siteHost), href)) }} /> : null}
      <ToolIntro kind={kind} title={title} lead={lead} marks={
        <ToolNetworkStrip networks={href === '/tools/social-image-checker' ? PHOTO_NETWORKS : LINK_CHECK_NETWORKS} label="Networks checked here" />
      } />
      {children}
      {kind === 'image' ? <ImageWorkedExample /> : <LinkWorkedExample />}
      <div className={styles.answers}>
        {questions.map(({ question, answer }) => (
          <section key={question}>
            <h2 className={H2_REFERENCE}>{question}</h2>
            <div className={`max-w-[38rem] space-y-3 ${LEAD}`}>{answer}</div>
          </section>
        ))}
      </div>
      <RelatedTools current={kind} />
    </article>
  );
}
