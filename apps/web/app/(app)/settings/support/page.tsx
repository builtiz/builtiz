import type { Metadata } from 'next';
import { TopBar } from '@/components/top-bar';
import { SupportForm } from '@/components/support-form';
import { supportReference } from '@/lib/support-message';

export const metadata: Metadata = { title: 'Help and feedback' };

export const dynamic = 'force-dynamic';

export default async function SupportPage({ searchParams }: { searchParams: Promise<{ ref?: string | string[]; topic?: string | string[] }> }) {
  const { ref, topic } = await searchParams;
  const billing = topic === 'billing';
  const reference = supportReference(ref);
  return <><TopBar title="Help and feedback" /><SupportForm key={reference ?? (billing ? 'billing' : 'help')} billing={billing} inApp={process.env.SUPPORT_IN_APP === 'on'} initialReference={reference} /></>;
}
