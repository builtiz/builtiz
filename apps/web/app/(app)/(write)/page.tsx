import { connection } from 'next/server';
import { EmptyState } from '@/components/empty-state';
import { Section } from '@/components/section';
import { WorkspaceArt } from '@/components/workspace-art';
import { readSiteSettings } from '@/lib/site-host';

export const metadata = { title: 'Write' };

/** Write with no draft open. On a narrow window only the list shows, so this pane is for wide windows. */
export default async function Write() {
  // The hosted root is shared with the public welcome. Keep either answer out of shared caches.
  if (readSiteSettings(process.env).siteHost) await connection();
  return (
    <Section aria-label="No draft is open" className="flex-1 justify-center">
      <div className="workspace-paper workspace-sketch mx-auto mb-3 w-40 rounded-2xl">
        <WorkspaceArt name="write" className="mx-auto h-20" />
      </div>
      <EmptyState compact title="Choose a draft to keep writing">
        <p>Or select <strong>New post</strong> to start one.</p>
      </EmptyState>
    </Section>
  );
}
