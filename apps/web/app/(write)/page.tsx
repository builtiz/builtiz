import { EmptyState } from '@/components/empty-state';
import { Section } from '@/components/section';

export const metadata = { title: 'Write' };

/** Write with no draft open. On a narrow window only the list shows, so this pane is for wide windows. */
export default function Write() {
  return (
    <Section aria-label="No draft is open" className="flex-1 justify-center">
      <EmptyState title="Choose a draft to keep writing">
        <p>Or press N to start a new draft.</p>
      </EmptyState>
    </Section>
  );
}
