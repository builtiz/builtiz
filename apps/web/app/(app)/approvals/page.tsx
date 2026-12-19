import type { Metadata } from 'next';
import { Approvals } from '@/components/approvals';
import { TopBar } from '@/components/top-bar';

export const metadata: Metadata = { title: 'Approvals' };

export default function ApprovalsPage() {
  return (
    <>
      <TopBar title="Approvals" illustration="approvals" />
      <Approvals />
    </>
  );
}
