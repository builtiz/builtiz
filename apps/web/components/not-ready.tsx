import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { EmptyState } from './empty-state';
import { Section } from './section';
import { TopBar } from './top-bar';

/** A screen that is in the menu but not built yet. It says so, and offers what does work. */
export function NotReady({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <TopBar title={title} />
      <Section aria-label={title}>
        <EmptyState
          title="This screen is not ready yet"
          action={
            <Button variant="secondary" asChild>
              <Link href="/">Go to Write</Link>
            </Button>
          }
        >
          <p>{children}</p>
          <p>You can write and save drafts today.</p>
        </EmptyState>
      </Section>
    </>
  );
}
