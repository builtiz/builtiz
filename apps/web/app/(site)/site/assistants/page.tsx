import type { Metadata } from 'next';
import { byAssistantName } from '@/lib/assistant-search';
import { serverAddress } from '@/lib/assistants';
import { isMcpAddress } from '@/lib/site-assistant-pages';
import { shownAssistants } from '@/lib/site-assistants';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { pageMetadata } from '@/lib/site-map';
import { assistantsStructuredData, jsonLd } from '@/lib/site-structured-data';
import { AssistantStory } from './assistant-story';

export function generateMetadata(): Metadata {
  return pageMetadata('/assistants');
}

export default function AssistantsPage() {
  const { siteHost, appUrl } = readSiteSettings(process.env);
  const address = serverAddress(appUrl ?? '');
  const shown = isMcpAddress(address) ? shownAssistants().sort(byAssistantName) : [];
  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(assistantsStructuredData(siteOrigin(siteHost), shown)) }} /> : null}
      <AssistantStory address={address} appUrl={appUrl} shown={shown} />
    </>
  );
}
