'use client';

import { EmptyState } from '@/components/empty-state';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';

/** Shown in place of a screen that stopped working, with the menu still there. */
export default function ScreenStopped({ reset }: { error: Error; reset: () => void }) {
  return (
    <Section aria-label="This screen stopped working" className="flex-1 justify-center">
      <EmptyState
        role="alert"
        title="Sorry, this screen stopped working"
        action={
          <Button variant="secondary" onClick={reset}>
            Try again
          </Button>
        }
      >
        <p>Text you typed is kept in this browser. Nothing else was changed.</p>
      </EmptyState>
    </Section>
  );
}
