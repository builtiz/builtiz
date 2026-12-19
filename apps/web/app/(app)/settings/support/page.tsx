import type { Metadata } from 'next';
import { TopBar } from '@/components/top-bar';
import { SupportForm } from '@/components/support-form';
import { supportReference } from '@/lib/support-message';

export const metadata: Metadata = { title: 'Help and feedback' };

export const dynamic = 'force-dynamic';

export default async function SupportPage({ searchParams }: { searchParams: Promise<{ ref?: string | string[]; topic?: string | string[] }> }) {
  const { ref, topic } = await searchParams;
  const reference = supportReference(ref);
  // Existing checkout links include a reference without an explicit topic.
  const billing = topic === 'billing' || (topic === undefined && reference !== null);
  return <><TopBar title="Help and feedback" /><SupportForm key={`${billing ? 'billing' : 'help'}-${reference ?? ''}`} billing={billing} inApp={process.env.SUPPORT_IN_APP === 'on'} initialReference={reference} /></>;
}
