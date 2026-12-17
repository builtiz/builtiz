import { ConnectionGuide } from './connection-guide';
import { ChevronRight } from 'lucide-react';
import type { Metadata } from 'next';
import type { CSSProperties, ReactNode } from 'react';
import Image, { type StaticImageData } from 'next/image';
import { notFound } from 'next/navigation';
import { wordsWithCode } from '@/components/command-words';
import { CopyText } from '@/components/site/copy-text';
import { serverAddress } from '@/lib/assistants';
import { accountLine, ASSISTANT_PAGES, connectWith, faqWith, type AssistantScreen, type ConnectStep, type Fix } from '@/lib/site-assistant-pages';
import { assistantHref, shownAssistants } from '@/lib/site-assistants';
import { phaseFrom } from '@/lib/site-claims';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { possessive } from '@/lib/possessive';
import { pageMetadata } from '@/lib/site-map';
import { assistantPageStructuredData, jsonLd } from '@/lib/site-structured-data';
import { FORM_PICTURES } from './pictures';
import { TEXT_LINK } from '@/components/site/text-link';
import { STEP } from '@/components/site/site-pieces';

/**
 * Every verified assistant uses the same setup, connection check and examples.
 * Keep commands in their steps. Extra guidance stays available without JavaScript.
 * Assistants without a test in the last 90 days return not-found.
 */
export const dynamicParams = false;

/** Builtiz's address for assistants: the hosted copy's, read at build. */
const settings = readSiteSettings(process.env);
const address = serverAddress(settings.appUrl ?? '');
const siteHost = settings.siteHost;

export function generateStaticParams(): { assistant: string }[] {
  // No page without a whole address to paste: a copy built with no app address and no MCP_URL draws none.
  return address.startsWith('http') ? shownAssistants().map((one) => ({ assistant: one.id })) : [];
}

function shown(id: string) {
  return shownAssistants().find((one) => one.id === id) ?? null;
}

export async function generateMetadata({ params }: { params: Promise<{ assistant: string }> }): Promise<Metadata> {
  const assistant = shown((await params).assistant);
  return assistant ? pageMetadata(assistantHref(assistant)) : {};
}

export default async function AssistantPage({ params }: { params: Promise<{ assistant: string }> }) {
  const assistant = shown((await params).assistant);
  const page = assistant ? ASSISTANT_PAGES[assistant.id] : undefined;
  if (!assistant || !page || !address.startsWith('http')) notFound();
  if (!page.connect) throw new Error(`Missing connection steps for ${assistant.name}`);
  const connect = connectWith(page.connect, address);
  const heading = `Connect ${assistant.name} to Builtiz`;
  const faq = faqWith(page.faq, address);
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  const account = accountLine({ prelaunch });

  const structuredData = siteHost ? (
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(assistantPageStructuredData(siteOrigin(siteHost), assistant, heading)) }} />
  ) : null;

  return (
    <>
      {structuredData}
      <ConnectionGuide
        assistant={assistant}
        heading={heading}
        page={page}
        connect={connect}
        account={account}
        address={address}
        faq={faq}
        fixes={connect.fixes?.length ? <Fixes fixes={connect.fixes} /> : null}
        renderStep={(step, number) => (
          <>
            <StepBody step={step} number={number} />
            {step.kind === 'path' && step.picture ? (
              <Hint title="Show the setup screen"><FormPicture id={assistant.id} name={assistant.name} picture={step.picture} /></Hint>
            ) : null}
          </>
        )}
      />
    </>
  );
}

function FullSize({ image, children }: { image: StaticImageData; children: ReactNode }) {
  return (
    <div className="relative">
      {children}
      <a href={image.src} tabIndex={-1} aria-hidden="true" className="absolute inset-0 cursor-zoom-in rounded-panel" />
    </div>
  );
}

function ZoomLink({ image, what }: { image: StaticImageData; what: string }) {
  return (
    <>
      <a href={image.src} className={TEXT_LINK}>
        {`Open the ${what} picture to zoom in`}
      </a>
      .
    </>
  );
}

function StepBody({ step, number }: { step: ConnectStep; number: number }) {
  switch (step.kind) {
    case 'path':
      return (
        <>
          <div className="@container mt-2">
            <p className={STEP}>{step.where}</p>
            <ol role="list" className="mt-2 flex w-fit max-w-full flex-col gap-1.5 rounded-xl bg-secondary px-2.5 py-2 text-body font-semibold @min-[22rem]:text-lead @min-[18rem]:flex-row @min-[18rem]:items-center @min-[18rem]:gap-1 @min-[22rem]:gap-2">
              {step.path.map((place, index) => (
                <li key={index} className="flex min-w-0 items-center gap-2 first:pl-6 @min-[18rem]:gap-1 @min-[18rem]:first:pl-0 @min-[22rem]:gap-2">
                  {index > 0 ? (
                    <>
                      <ChevronRight aria-hidden="true" className="size-4 shrink-0 rotate-90 text-ink-secondary @min-[18rem]:rotate-0" />
                      <span className="sr-only">then </span>
                    </>
                  ) : null}
                  <span>{place}</span>
                </li>
              ))}
            </ol>
          </div>
          {step.fields.length > 0 ? (
            <dl className="mt-4 flex flex-col divide-y divide-input-edge/30 rounded-lg bg-card shadow-card">
              {step.fields.map((field) => (
                <div key={field.label} className="grid gap-x-4 gap-y-1 px-3.5 py-3 sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-center">
                  <dt className="text-body font-semibold text-ink-secondary">{field.label}</dt>
                  <dd className="min-w-0 text-body">
                    {field.copy ? (
                      <CopyText kind="address" text={field.value} what={`the ${field.label}, step ${number}`} inCard joined />
                    ) : field.download ? (
                      <a href={field.download} download className="inline-flex min-h-11 items-center underline underline-offset-4 sm:min-h-8 pointer-coarse:min-h-11">
                        {field.value}
                      </a>
                    ) : (
                      field.value
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
          <p className={`mt-4 ${STEP}`}>{wordsWithCode(step.line)}</p>
        </>
      );
    case 'press':
    case 'allow':
      return <p className={`mt-2 ${STEP}`}>{wordsWithCode(step.line)}</p>;
    case 'command':
      return (
        <>
          <p className={`mt-2 ${STEP}`}>{wordsWithCode(step.line)}</p>
          <CopyText kind="command" joined text={step.command} what={`the command, step ${number}`} />
        </>
      );
    default: {
      const unknown: never = step;
      throw new Error(`No drawing for the step ${JSON.stringify(unknown)}`);
    }
  }
}

function FormPicture({ id, name, picture }: { id: string; name: string; picture: AssistantScreen }) {
  const image = FORM_PICTURES[id];
  if (!image) throw new Error(`No picture of ${possessive(name)} form: add form-${id}.webp to pictures.ts.`);
  return (
    <figure className="m-0 mt-5 w-full max-w-[min(30rem,var(--own))]" style={{ '--own': `${Math.round(image.width / 2)}px` } as CSSProperties}>
      <FullSize image={image}>
        <Image src={image} alt={picture.alt} width={Math.round(image.width / 2)} height={Math.round(image.height / 2)} unoptimized className="h-auto w-full rounded-panel" />
      </FullSize>
      <figcaption className="mt-2 text-xs text-muted-foreground">
        <ZoomLink image={image} what="form" />
      </figcaption>
    </figure>
  );
}

function Hint({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="mt-1">
      <summary className="w-fit cursor-pointer rounded-md py-3 text-body font-semibold underline underline-offset-4 hover:decoration-2">{title}</summary>
      {children}
    </details>
  );
}

function Fixes({ fixes }: { fixes: Fix[] }) {
  return (
    <div className="rounded-lg bg-card shadow-card">
      <p aria-hidden="true" className="hidden grid-cols-[16rem_minmax(0,1fr)] gap-x-6 border-b border-input-edge/30 px-4 py-3 text-body font-semibold text-ink-secondary sm:grid">
        <span>What happens</span>
        <span>What to do</span>
      </p>
      <dl className="flex flex-col divide-y divide-input-edge/30">
        {fixes.map((fix) => (
          <div key={fix.happens} className="grid gap-x-6 gap-y-1.5 px-4 py-4 sm:grid-cols-[16rem_minmax(0,1fr)]">
            <dt className="text-lead leading-6 font-semibold">{wordsWithCode(fix.happens)}</dt>
            <dd className="text-lead leading-6 text-ink-secondary">{wordsWithCode(fix.todo)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
