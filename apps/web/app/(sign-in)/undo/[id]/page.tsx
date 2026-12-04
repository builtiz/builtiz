import type { Metadata } from 'next';
import { UndoLinkScreen } from '@/components/undo-link';

export const metadata: Metadata = { title: 'Stop this post?', robots: { index: false, follow: false }, referrer: 'no-referrer' };

/** The Undo link from the email for an AI assistant's post due within 1 hour (Post now, or a schedule that soon). Open signed out; changes nothing until pressed. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <UndoLinkScreen id={id} />;
}
