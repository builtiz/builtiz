import type { Metadata } from 'next';
import { ComparisonDirectory } from '@/components/site/competitor-comparison';
import { pageMetadata } from '@/lib/site-map';

export const metadata: Metadata = pageMetadata('/compare');

export default function ComparePage() {
  return <ComparisonDirectory />;
}
