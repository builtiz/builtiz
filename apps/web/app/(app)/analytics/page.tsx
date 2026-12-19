import { Suspense } from 'react';
import type { Metadata } from 'next';
import { PublishingAnalytics } from '@/components/publishing-analytics';

export const metadata: Metadata = { title: 'Analytics' };

export default function AnalyticsPage() {
  return <Suspense><PublishingAnalytics /></Suspense>;
}
