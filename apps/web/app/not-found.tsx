import Link from 'next/link';
import { EmptyState } from '@/components/empty-state';
import { Section } from '@/components/section';
import { TopBar } from '@/components/top-bar';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <>
      <TopBar title="Page not found" />
      <Section aria-label="Page not found">
        <EmptyState
          title="Builtiz has no page at this address"
          action={
            <Button variant="secondary" asChild>
              <Link href="/">Go to Write</Link>
            </Button>
          }
        >
          <p>The address may have a typing mistake, or the page was removed.</p>
        </EmptyState>
      </Section>
    </>
  );
}
