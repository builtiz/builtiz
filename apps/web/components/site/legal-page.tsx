import Link from 'next/link';
import { ReferenceHeader, type PolicyArt } from './reference-header';
import type { ReactNode } from 'react';
import { H2_REFERENCE } from '@/components/site/site-pieces';
import { TEXT_LINK } from '@/components/site/text-link';

/**
 * `Prose`, for the legal pages (privacy, data deletion, terms, refunds): one `h1`, the date it took effect, a short
 * summary, a numbered contents list, then the sections. Reading width 680 px, body 17/28. From 1024 px the contents
 * sit at the left and stay in view while the page scrolls; narrower, they come after the summary. Plain HTML, so
 * every part works without JavaScript, and each section is a link (`#id`) for reviewers.
 */
export interface LegalSection {
  /** The section's address on the page, `#id`. Kept once published: other sites link to it. */
  id: string;
  /** At most 6 words. */
  title: string;
  body: ReactNode;
}

export function LegalPage({
  title,
  art = 'terms',
  effective,
  summary,
  sections,
}: {
  title: string;
  art?: PolicyArt;
  /** The day the policy in force took effect, as `YYYY-MM-DD`. */
  effective: string;
  /** A short summary in a white card, under its own heading (`summary.title`), so it is found by heading too. */
  summary?: { title: string; body: ReactNode; action?: ReactNode };
  sections: LegalSection[];
}) {
  return (
    <article>
      <ReferenceHeader art={art} title={title}>
        <p className="text-lead text-ink-secondary">
          Effective <time dateTime={effective}>{longDate(effective)}</time>.
        </p>
        <a className="mt-2 inline-flex min-h-11 items-center font-semibold underline underline-offset-4" href="#contents">Jump to contents ↓</a>
      </ReferenceHeader>
      <div className="mx-auto grid w-[90%] max-w-6xl grid-cols-[minmax(0,1fr)] pt-6 pb-20 sm:pt-10 lg:grid-cols-[minmax(14rem,18rem)_minmax(0,42.5rem)] lg:gap-x-16 lg:pb-28">
        {summary ? (
          <section aria-labelledby="summary" className="rounded-panel bg-[#f2f5ff] px-6 py-6 text-title leading-7 sm:px-8 lg:col-start-2">
            <h2 id="summary" className="text-step font-bold">
              {summary.title}
            </h2>
            <div className="mt-3">{summary.body}</div>
            {summary.action ? <div className="mt-5">{summary.action}</div> : null}
          </section>
        ) : null}

        <nav id="contents" aria-labelledby="contents-title" className="mt-6 rounded-2xl border border-input-edge/40 bg-card p-5 shadow-card lg:sticky lg:top-24 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:mt-0 lg:max-h-[calc(100dvh-7rem)] lg:self-start lg:overflow-y-auto lg:-mr-1.5 lg:p-6">
          <h2 id="contents-title" className="text-step font-semibold">
            On this page
          </h2>
          {/* The numbers hang left of the list and the box scrolls (which clips sideways too), so the pad holds two
              digits. Browsers set list numbers in tabular figures, which in this typeface widen the full stop: reset. */}
          <ol className="mt-2 flex list-decimal flex-col pl-7 text-body text-ink-secondary marker:text-muted-foreground marker:[font-variant-numeric:normal]">
            {sections.map((section) => (
              <li key={section.id} className="pl-1">
                <a href={`#${section.id}`} className="inline-flex min-h-11 items-center rounded-sm underline-offset-4 hover:text-foreground hover:underline lg:min-h-9 pointer-coarse:min-h-11">
                  {section.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="lg:col-start-2">
          {sections.map((section, index) => (
            <section key={section.id} id={section.id} className="mt-8 scroll-mt-24 border-t border-input-edge/25 pt-7 target:border-foreground sm:mt-10 sm:pt-8">
              <h2 className={H2_REFERENCE}>
                {index + 1}. {section.title}
              </h2>
              <div className="mt-4 text-title leading-7">{section.body}</div>
            </section>
          ))}
          <nav aria-label="Related policies" className="mt-10 rounded-panel bg-[#f2f5ff] px-6 py-5">
            <p className="text-lead font-semibold">Related policies</p>
            <div className="mt-1 flex flex-wrap gap-x-6">
              {([['privacy', '/privacy', 'Privacy'], ['deletion', '/data-deletion', 'Data deletion'], ['terms', '/terms', 'Terms'], ['refunds', '/refunds', 'Refunds']] as const)
                .filter(([key]) => key !== art).map(([key, href, label]) => (
                  <Link key={key} className="inline-flex min-h-11 items-center font-medium underline underline-offset-4" href={href}>{label}</Link>
                ))}
            </div>
          </nav>
          {/* The contents are in view only from 1024 px; narrower, a way back to them from the end. */}
          <p className="mt-12 lg:hidden">
            <a href="#contents" className="inline-flex min-h-11 items-center rounded-sm text-body font-medium underline underline-offset-4 hover:decoration-2 active:decoration-2">
              Back to the contents
            </a>
          </p>
        </div>
      </div>
    </article>
  );
}

/** A paragraph of a legal page. */
export function P({ children }: { children: ReactNode }) {
  return <p className="mt-4 first:mt-0">{children}</p>;
}

/** A heading inside a section. */
export function H3({ children }: { children: ReactNode }) {
  return <h3 className="mt-8 text-step font-bold first:mt-0">{children}</h3>;
}

/** A list of a legal page. `numbered` for steps. */
export function List({ children, numbered = false }: { children: ReactNode; numbered?: boolean }) {
  const Tag = numbered ? 'ol' : 'ul';
  return <Tag className={`mt-4 flex flex-col gap-2 pl-6 first:mt-0 ${numbered ? 'list-decimal' : 'list-disc'} marker:text-muted-foreground marker:[font-variant-numeric:normal]`}>{children}</Tag>;
}

/** A link inside legal text, in the look of every sentence link on the site (`TEXT_LINK`); a plain `<a>`, as it was. */
export function A({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className={TEXT_LINK}>
      {children}
    </a>
  );
}

/**
 * A table of a legal page: a real table from 640 px; under it, one block per row with each value under its column's
 * name, so nothing scrolls sideways on a phone. Both are plain HTML; only one is shown at a width.
 */
export function LegalTable({ caption, columns, rows }: { caption: string; columns: string[]; rows: ReactNode[][] }) {
  return (
    <div className="mt-6">
      <table className="hidden w-full border-collapse text-left text-body leading-[1.5rem] sm:table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-input-edge/60">
            {columns.map((column) => (
              <th key={column} scope="col" className="py-2 pr-4 align-bottom font-semibold">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className="border-b border-input-edge/30 align-top">
              {row.map((cell, c) =>
                c === 0 ? (
                  <th key={c} scope="row" className="py-3 pr-4 font-semibold">
                    {cell}
                  </th>
                ) : (
                  <td key={c} className="py-3 pr-4 text-ink-secondary">
                    {cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <ul role="list" aria-label={caption} className="flex flex-col gap-3 sm:hidden">
        {rows.map((row, r) => (
          <li key={r} className="rounded-xl bg-card px-5 py-4 text-body shadow-card">
            <p className="leading-[1.5rem] font-semibold">{row[0]}</p>
            <dl className="mt-2 flex flex-col gap-2">
              {row.slice(1).map((cell, c) => (
                <div key={c}>
                  <dt className="text-xs font-semibold text-muted-foreground">{columns[c + 1]}</dt>
                  <dd className="leading-[1.5rem] text-ink-secondary">{cell}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** `2026-11-26` as "November 26, 2026", the same on every server. */
export function longDate(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
