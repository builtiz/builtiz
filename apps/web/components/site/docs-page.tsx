import { ChevronDown } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { CopyText } from './copy-text';
import { LegalTable, longDate } from './legal-page';
import { ReferenceHeader } from './reference-header';
import { H2_REFERENCE, LEAD, STANDALONE_LINK, STEP } from './site-pieces';
import { TEXT_LINK } from './text-link';
import type { SelfHostBlock } from '@/lib/self-host-page';

interface DocsSection {
  id: string;
  title: string;
  body: ReactNode;
}

const contentsLink = 'inline-flex min-h-11 items-center rounded-sm underline-offset-4 hover:text-foreground hover:underline lg:min-h-9 pointer-coarse:min-h-11';

/**
 * One guide under /docs (docs/site-guide.md, "Docs"): where it sits, its task as the `h1`, then its sections in a
 * 680 px column. From 1024 px the contents stay in view at the left. Narrower, they are one closed line, so a phone
 * reaches the first command sooner. Plain HTML: only Copy needs JavaScript.
 */
export function DocsPage({ title, lead, checked, sections }: {
  title: string;
  lead: string;
  /** What the commands were run on, and the day (`YYYY-MM-DD`). */
  checked: { on: string; release: string };
  sections: DocsSection[];
}) {
  const list = (
    <ul className="mt-2 flex flex-col text-body text-ink-secondary">
      {sections.map((section) => (
        <li key={section.id}><a href={`#${section.id}`} className={contentsLink}>{section.title}</a></li>
      ))}
    </ul>
  );
  return (
    <article>
      <ReferenceHeader art="puffin" title={title}>
        <p className={LEAD}>{lead}</p>
        <Link href="/docs" className={`mt-2 ${STANDALONE_LINK}`}>All docs</Link>
      </ReferenceHeader>
      <div className="mx-auto grid w-[90%] max-w-6xl grid-cols-[minmax(0,1fr)] pt-6 pb-20 sm:pt-10 lg:grid-cols-[minmax(14rem,18rem)_minmax(0,42.5rem)] lg:gap-x-16 lg:pb-28">
        <details className="group/contents rounded-2xl border border-input-edge/40 bg-card px-5 shadow-card lg:hidden">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between rounded-sm text-lead font-semibold [&::-webkit-details-marker]:hidden">
            On this page
            <ChevronDown aria-hidden="true" className="size-5 group-open/contents:rotate-180" />
          </summary>
          <nav aria-label="On this page" className="pb-3">{list}</nav>
        </details>
        <nav aria-labelledby="contents-title" className="hidden rounded-2xl border border-input-edge/40 bg-card p-6 shadow-card lg:sticky lg:top-24 lg:block lg:max-h-[calc(100dvh-7rem)] lg:self-start lg:overflow-y-auto">
          <h2 id="contents-title" className="text-step font-semibold">On this page</h2>
          {list}
        </nav>
        <div className="min-w-0">
          {sections.map((section) => (
            <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`} className="mt-8 scroll-mt-24 border-t border-input-edge/25 pt-7 target:border-foreground sm:mt-10 sm:pt-8 lg:first:mt-0 lg:first:border-t-0 lg:first:pt-0">
              <h2 id={`${section.id}-title`} className={H2_REFERENCE}>{section.title}</h2>
              <div className="mt-4 flex flex-col gap-4">{section.body}</div>
            </section>
          ))}
          <p className="mt-10 text-body text-ink-secondary">
            Last checked <time dateTime={checked.on}>{longDate(checked.on)}</time>, on {checked.release}.
          </p>
        </div>
      </div>
    </article>
  );
}

/** Text with the parts between backticks drawn as code, which a page's translator leaves as they are. An address is a link. */
function words(text: string): ReactNode {
  return text.split('`').map((part, index) => (index % 2 ? part.startsWith('http://') ? <a key={index} href={part} translate="no" className={`${TEXT_LINK} [overflow-wrap:anywhere]`}>{part}</a> : <code key={index} translate="no" className="rounded bg-secondary px-1 py-0.5 font-mono text-[0.9em] [overflow-wrap:anywhere]">{part}</code> : part));
}

/** What a guide's section holds, from its data. */
export function DocsBlocks({ blocks }: { blocks: SelfHostBlock[] }) {
  return blocks.map((block, index) => {
    if ('text' in block) return <p key={index} className={STEP}>{words(block.text)}</p>;
    if ('warning' in block) return <p key={index} className="rounded-2xl bg-needs-you p-5 text-title leading-7 font-semibold text-needs-you-foreground">{words(block.warning)}</p>;
    if ('command' in block) return <div key={index}><CopyText kind="command" inCard text={block.command} what={block.what} /></div>;
    if ('bullets' in block) {
      return (
        <ul key={index} className="flex list-disc flex-col gap-2 pl-6 text-title leading-7 marker:text-muted-foreground">
          {block.bullets.map((line) => <li key={line}>{words(line)}</li>)}
        </ul>
      );
    }
    if ('outcomes' in block) {
      return (
        <div key={index} className="-mt-4">
          <LegalTable caption="What each status means and what to do" columns={['Builtiz says', 'What it means', 'What to do']} rows={block.outcomes.map(({ says, means, next }) => [says, means, next])} />
        </div>
      );
    }
    return (
      <ol key={index} className="flex list-decimal flex-col gap-5 pl-7 marker:text-step marker:font-semibold">
        {block.steps.map((step) => (
          <li key={step.title} className="pl-1 text-title leading-7">
            <h3 className="text-step font-semibold">{step.title}</h3>
            <p className="[overflow-wrap:anywhere]">{words(step.text)}</p>
            {step.command ? <div className="mt-3"><CopyText kind="command" inCard text={step.command} what={step.what ?? 'the command'} /></div> : null}
          </li>
        ))}
      </ol>
    );
  });
}
