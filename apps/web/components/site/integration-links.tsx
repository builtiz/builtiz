import Link from 'next/link';
import { networkPages } from '@/lib/site-networks';
import { assistantRows } from '@/lib/site-assistant-pages';
import { NetworkIcon } from './network-icon';
import { AssistantLogo } from '@/components/assistant-logo';
import css from './showcase.module.css';

export function IntegrationLinks({ address, kind }: { address: string; kind: 'networks' | 'assistants' }) {
  const rows = assistantRows(address);
  return (
    <div className={css.rack}>
      {kind === 'networks' && <section aria-label="Posting networks">
        <h2>Schedule posts on</h2>
        <div className={css.items}>
          {networkPages().filter(page => !page.inReview).slice(0, 8).map(page => (
            <Link key={page.slug} href={page.href}>
              <span><NetworkIcon network={page.slug} className="size-7" /></span>
              <span>{page.name}{page.slug === 'x' && ' (paid)'}</span>
            </Link>
          ))}
        </div>
        <Link className={css.tryLink} href="/networks">Compare network requirements</Link>
      </section>}
      {kind === 'assistants' && <section aria-label={rows.length > 0 ? 'Supported AI assistants' : 'AI assistant connections'}>
        <h2>Optional AI assistance</h2>
        <p className="mt-1 text-body text-ink-secondary">Draft in the assistant you already use, or write directly in Builtiz.</p>
        {rows.length > 0 ? <div className={css.items}>
          {rows.slice(0, 6).map(row => (
            <Link key={row.id} href={row.href}>
              <span><AssistantLogo id={row.id} size="directory" /></span>
              <span>{row.name}</span>
            </Link>
          ))}
        </div> : null}
        <div className="flex flex-wrap justify-center gap-x-5">
          <Link className={css.tryLink} href="/assistants">Setup and access</Link>
          {rows.length > 0 ? <a className={css.tryLink} href="#example">Try an AI draft example</a> : null}
        </div>
      </section>}
    </div>
  );
}
