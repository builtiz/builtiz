import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { serverAddress } from '@/lib/assistants';
import { isMcpAddress } from '@/lib/site-assistant-pages';
import { assistantHref, shownAssistants } from '@/lib/site-assistants';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { pageMetadata } from '@/lib/site-map';
import { assistantPageStructuredData, jsonLd } from '@/lib/site-structured-data';
import { ConnectionGuide } from './connection-guide';

export const dynamicParams = false;
const { siteHost, appUrl } = readSiteSettings(process.env);
const address = serverAddress(appUrl ?? '');

export function generateStaticParams() {
  return isMcpAddress(address) ? shownAssistants().map(({ id }) => ({ assistant: id })) : [];
}

function shown(id: string) {
  return shownAssistants().find((one) => one.id === id);
}

type PageProps = { params: Promise<{ assistant: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const assistant = shown((await params).assistant);
  return assistant ? pageMetadata(assistantHref(assistant)) : {};
}

export default async function AssistantPage({ params }: PageProps) {
  const assistant = shown((await params).assistant);
  if (!assistant || !isMcpAddress(address)) notFound();
  const heading = `Connect ${assistant.name} to Builtiz`;
  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(assistantPageStructuredData(siteOrigin(siteHost), assistant, heading)) }} /> : null}
      <ConnectionGuide assistant={assistant} address={address} appUrl={appUrl} />
    </>
  );
}
