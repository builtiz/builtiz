import type { Metadata } from 'next';
import { CompetitorComparison } from '@/components/site/competitor-comparison';
import { pageMetadata } from '@/lib/site-map';

export const metadata: Metadata = pageMetadata('/compare/buffer');

export default function BufferPage() {
  return <CompetitorComparison competitor="buffer" />;
}
