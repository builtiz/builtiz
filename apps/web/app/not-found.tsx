import Link from 'next/link';
import { TopBar } from '../components/top-bar';

export default function NotFound() {
  return (
    <>
      <TopBar title="Page not found" />
      <section className="card" aria-label="Page not found">
        <div className="empty">
          <h2>Builtiz has no page at this address</h2>
          <p className="secondary">The address may have a typing mistake, or the page was removed.</p>
          <Link href="/" className="button">
            Go to Write
          </Link>
        </div>
      </section>
    </>
  );
}
