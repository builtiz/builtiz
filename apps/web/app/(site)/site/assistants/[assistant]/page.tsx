import type { Metadata } from 'next';
import type { CSSProperties, ReactNode } from 'react';
import Image, { getImageProps, type StaticImageData } from 'next/image';
import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { CodexExamples } from './codex-examples';
import styles from '@/components/site/draft-example.module.css';
import { notFound } from 'next/navigation';
import { AssistantLogo } from '@/components/site/assistant-logo';
import { wordsWithCode } from '@/components/command-words';
import { CopyText } from '@/components/site/copy-text';
import { serverAddress } from '@/lib/assistants';
import { accountLine, approvalsHref, ASSISTANT_CAN, ASSISTANT_PAGES, connectCount, connectWith, DISCONNECT_IN_BUILTIZ, faqWith, type AssistantScreen, type ConnectStep, type Fix, type TryIt } from '@/lib/site-assistant-pages';
import { ASSISTANTS_HREF, assistantHref, shownAssistants, stepWith } from '@/lib/site-assistants';
import { phaseFrom } from '@/lib/site-claims';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { possessive } from '@/lib/possessive';
import { checkedWords } from '@/lib/site-networks';
import { pageMetadata } from '@/lib/site-map';
import { assistantPageStructuredData, jsonLd } from '@/lib/site-structured-data';
import captureList from '@/lib/site-captures.json';
import { ALLOW_PICTURES, APPROVALS_PHONE_PICTURES, ASSISTANT_PICTURES, CHAT_PICTURES, FORM_PICTURES } from './pictures';
import { TEXT_LINK, TextLink } from '@/components/site/text-link';
import { ClosedLine } from '@/components/site/closed-line';
import { Question, Questions } from '@/components/site/questions';
import { Bullets, H2_REFERENCE as H2, LEAD, STANDALONE_LINK, STEP } from '@/components/site/site-pieces';

/**
 * Each tested guide opens with requirements and two paths, setup and a first draft.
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
  const steps = [assistant.step, ...assistant.steps].map((step) => stepWith(step, address));
  const picture = ASSISTANT_PICTURES[assistant.id];
  const pictureAlt = captureList.captures.find((one) => one.id === `approvals-${assistant.id}`)?.alt ?? '';
  // Its steps in the form you copy and see, once walked in it (Register 10 Dec, 9), with the address filled in; else
  // its tested sentences.
  const connect = page.connect ? connectWith(page.connect, address) : undefined;
  const codex = assistant.id === 'codex';
  const count = connectCount(assistant);
  const faq = faqWith(page.faq, address);
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  const account = accountLine({ prelaunch });
  const approvals = approvalsHref({ prelaunch, appUrl: settings.appUrl });

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(assistantPageStructuredData(siteOrigin(siteHost), assistant)) }} /> : null}
      {/* A long file path in a step (~/.config/devin/mcp_config.json) breaks rather than widens the page on a phone. */}
      <article className="pt-8 pb-20 [overflow-wrap:break-word] sm:pt-12 lg:pb-28">
        {codex && picture ? (
          <div className="grid items-center gap-8 lg:grid-cols-[1fr_1.1fr] xl:gap-14">
            <header className="max-w-[34rem]">
              <div className="flex items-center gap-3 text-lead font-semibold">
                <AssistantLogo id="codex" size="row" />
                <Link href={ASSISTANTS_HREF} className={STANDALONE_LINK}>AI assistants</Link>
                <span className="text-muted-foreground" aria-hidden="true">/</span>
                Codex
              </div>
              <h1 className="mt-5 text-hero-phone text-balance sm:text-hero">Schedule social posts from Codex</h1>
              <p className={`mt-4 max-w-[30rem] ${LEAD}`}>{page.lead}</p>
              <p className="mt-3 text-lead font-semibold">Use your existing AI plan. No extra AI fees from Builtiz.</p>
              <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-lead">
                <a data-slot="button" data-main href="#connect" className={`${buttonVariants({ size: 'hero' })} shadow-main`}>Set up Codex</a>
                <a href="#first-draft" className={STANDALONE_LINK}>Try a draft</a>
              </div>
              <p className="mt-5 text-body leading-6 text-ink-secondary">{account} {page.before}</p>
              <ClosedLine />
            </header>
            <CodexExamples />
          </div>
        ) : (
          <div className={picture ? 'flex flex-col gap-10 lg:flex-row lg:items-start lg:gap-8 xl:gap-10' : undefined}>
            <header className={picture ? 'max-w-[44rem] lg:min-w-0 lg:flex-1' : 'max-w-[44rem]'}>
              <p className="text-body font-semibold text-ink-secondary">
                <Link href={ASSISTANTS_HREF} className="inline-flex min-h-11 items-center underline underline-offset-4 hover:decoration-2 active:decoration-2">
                  AI assistants
                </Link>
              </p>
              <div className="mt-3 flex items-center gap-4">
                <AssistantLogo id={assistant.id} size="page" />
                <h1 className="text-hero-phone text-balance sm:text-hero">{`Builtiz in ${assistant.name}`}</h1>
              </div>
              <p className={`mt-4 max-w-[36rem] ${LEAD}`}>{page.lead}</p>
              <div className="mt-4 max-w-[36rem] space-y-1 text-lead leading-6">
                <p>{account} {page.before}</p>
                <p className="text-ink-secondary">Use your existing AI plan. No extra AI fees from Builtiz.</p>
              </div>
              <ClosedLine />
              <div className="mt-3 flex flex-wrap items-center gap-x-6 text-lead">
                <a href="#connect" className={STANDALONE_LINK}>Setup steps</a>
                {connect ? <a href="#first-draft" className={STANDALONE_LINK}>Try a draft</a> : null}
              </div>
            </header>
            {picture ? (
              <ApprovalsPicture id={assistant.id} wide={picture} alt={pictureAlt} caption={`Sample draft from ${assistant.name} in Approvals.`} />
            ) : null}
          </div>
        )}

        <div className="mt-10 grid items-start gap-8 border-t border-input-edge/30 pt-8 lg:grid-cols-[1.35fr_1fr] lg:gap-12">
          <section aria-labelledby="connect" className="min-w-0 max-w-[48rem]">
            <h2 id="connect" className={`scroll-mt-24 ${H2}`}>
              {`Connect in ${count} ${count === 1 ? 'step' : 'steps'}`}
            </h2>
            {connect ? (
              <>
                {assistant.id === 'codex' ? (
                  <p className={`mt-3 ${LEAD}`}>Already connected in ChatGPT? If you use the same account, <TextLink href="#first-draft">try a draft</TextLink> before adding Builtiz again.</p>
                ) : null}
                <ol role="list" className="mt-6 flex flex-col">
                  {connect.steps.map((step, index) => (
                    <ConnectItem key={step.title} step={step} number={index + 1} id={assistant.id} name={assistant.name} />
                  ))}
                </ol>
              </>
            ) : (
            /* `role="list"`: the site's CSS takes the list style away, and Safari then drops the list from screen readers. */
            <ol role="list" className="mt-6 flex flex-col">
              {steps.map((step, index) => (
                <li key={step.words} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-4 border-t border-input-edge/30 py-6 first:border-t-0 first:pt-0">
                  <span aria-hidden="true" className="text-display font-extrabold tabular-nums">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <p className={STEP}>
                      {/* The big number is hidden from screen readers, so they hear the step's number here, as "Copy step 1" names it. */}
                      <span className="sr-only">{`Step ${index + 1}. `}</span>
                      {wordsWithCode(step.words)}
                    </p>
                    {/* Tested sentences, on a page not yet walked in the steps you copy and see (none shown today): drawn
                        light, as nothing marks what they copy as a command run in a terminal. */}
                    {step.copy ? <CopyText kind={step.copy.includes('\n') ? 'lines' : 'address'} text={step.copy} what={`step ${index + 1}`} /> : null}
                  </div>
                </li>
              ))}
            </ol>
            )}
          </section>

          {connect ? (
            <TryItPart tryIt={connect.tryIt} id={assistant.id} name={assistant.name} chat={connect.chat} approvalsHref={approvals} />
          ) : null}
        </div>

        <section aria-labelledby="help" className="mt-10 max-w-[48rem]">
          <h2 id="help" className={H2}>More help</h2>
          <div className="mt-4 divide-y divide-input-edge/30 border-y border-input-edge/30">
            {connect?.fixes?.length ? (
              <Help id="different" title="Troubleshooting">
                <Fixes fixes={connect.fixes} />
              </Help>
            ) : null}
            <Help id="prompts" title={`More ways to use ${assistant.name}`}>
              <Bullets lines={page.prompts} draw={wordsWithCode} />
              {connect ? <p className={`mt-4 ${STEP}`}><TextLink href={`${ASSISTANTS_HREF}#draft-example`}>See one draft adapted for two networks</TextLink></p> : null}
            </Help>
            <Help id="can" title={`What ${assistant.name} can do`}>
              <Bullets lines={ASSISTANT_CAN} draw={wordsWithCode} />
            </Help>
            <Help id="limits" title="Requirements and test details">
              <Bullets lines={page.limits} draw={wordsWithCode} />
              <p className="mt-3 text-body text-ink-secondary">
                {`Last tested in ${assistant.name} on `}
                <time dateTime={assistant.lastTested!}>{checkedWords(assistant.lastTested!)}</time>.
                {` We checked ${possessive(assistant.name)} help page on `}
                <time dateTime={assistant.source.readOn}>{checkedWords(assistant.source.readOn)}</time>.
              </p>
            </Help>
            {connect?.steps[0]?.kind === 'command' ? (
              <Help id="manual" title="Builtiz address for manual setup">
                <CopyText kind="address" text={address} what="Builtiz's address" />
              </Help>
            ) : null}
            <Help id="disconnect" title="How to disconnect">
              <Bullets lines={[DISCONNECT_IN_BUILTIZ, page.disconnect]} draw={wordsWithCode} />
            </Help>
          </div>
        </section>

        <section aria-labelledby="questions" className={codex ? 'mt-10 border-t border-input-edge/30 pt-8' : 'mt-10 max-w-[48rem]'}>
          <h2 id="questions" className={H2}>
            Questions
          </h2>
          <Questions flush columns={codex ? 2 : 1} className="mt-6">
            {faq.map((item) => (
              <Question key={item.q} q={wordsWithCode(item.q)}>
                {wordsWithCode(item.a)}
                {/* Settings lines keep their lines with Copy, so `url = "…"` never breaks after its `=` on a phone. */}
                {item.lines ? <CopyText kind="lines" text={item.lines} what="the settings lines" /> : null}
              </Question>
            ))}
          </Questions>
        </section>
      </article>
    </>
  );
}

function Help({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <details id={id} className="scroll-mt-24">
      <summary className="cursor-pointer rounded-md py-4 text-title font-semibold hover:underline">{title}</summary>
      <div className="pb-6">{children}</div>
    </details>
  );
}

/**
 * A place to open as the assistant names it: a white chip with the card's shadow and no line, so it shows on the grey
 * canvas (`secondary` is the canvas's own grey) and still reads as a label to find, not a button to press. At 15 px, so
 * it is not small beside the 17 px sentence it finishes.
 */
function Label({ children }: { children: string }) {
  return <span className="inline-flex items-center rounded-md bg-card px-2 py-0.5 text-lead leading-6 font-medium shadow-card">{children}</span>;
}

/**
 * Approvals, as the page's first picture: the wide capture from 40rem (640 px at the browser's usual font size), and
 * under it the capture taken at a phone's width (`approvals-{id}-phone`), so its words are not drawn at half size on a
 * phone (the 13 Dec site audit measured 53% at 390 px). One `<picture>`, so a browser downloads only the one it shows,
 * and still first (`fetchPriority`). The swap is in rem, as the width cap under it (`max-sm`, 40rem) is: in px the two
 * disagreed at any other font size (#141's review: the wide picture at 54% at a 20 px font, 640 to 790 px wide).
 */
function ApprovalsPicture({ id, wide, alt, caption }: { id: string; wide: StaticImageData; alt: string; caption: string }) {
  const phone = APPROVALS_PHONE_PICTURES[id];
  const half = (image: StaticImageData) => ({ width: Math.round(image.width / 2), height: Math.round(image.height / 2) });
  const { props } = getImageProps({ src: phone ?? wide, alt, ...half(phone ?? wide), unoptimized: true, loading: 'eager', fetchPriority: 'high' });
  return (
    // Under 40rem the figure, caption too, is no wider than the phone capture's own size, so a wide phone does not blow
    // it up and the caption keeps to the picture's width. From 40rem, never past the wide capture's own size either: a
    // cap in rem alone drew it at 125% at a 20 px browser font (bundle B's review).
    <figure
      style={{ '--wide-width': `${half(wide).width}px`, ...(phone ? { '--phone-width': `${half(phone).width}px` } : {}) } as CSSProperties}
      className={`m-0 w-full max-w-[min(42.5rem,var(--wide-width))] lg:w-[45%] lg:shrink-0 xl:w-1/2 ${phone ? 'max-sm:max-w-(--phone-width)' : ''}`}
    >
      <picture>
        {phone ? <source media="(min-width: 40rem)" srcSet={wide.src} {...half(wide)} /> : null}
        <img {...props} alt={alt} className="h-auto w-full rounded-panel shadow-lift" />
      </picture>
      <figcaption className="mt-3 text-xs text-muted-foreground">{caption}</figcaption>
    </figure>
  );
}

/**
 * A picture taken by hand in a walk, which cannot be retaken at a phone's width (Register 12 Dec, 6): a tap on it opens
 * its file, where it can be zoomed, as a plain link. The image stays an image for screen readers, with its alt; the
 * tap is an empty layer over it, hidden from them and out of the tab order, since the caption's link (`ZoomLink`)
 * goes to the same file.
 */
function FullSize({ image, children }: { image: StaticImageData; children: ReactNode }) {
  return (
    <div className="relative">
      {children}
      <a href={image.src} tabIndex={-1} aria-hidden="true" className="absolute inset-0 cursor-zoom-in rounded-panel" />
    </div>
  );
}

/** The caption's way to the same file, named for what it opens so two on a page can be told apart. */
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

/**
 * A real chat in the assistant, from a walk, dated (Register 10 Dec, 10), in "Try it" as what the person will see
 * (Register 13 Dec, 2). Its text is too small to read on a phone, so its alt says what it shows. The page does not build
 * without the picture.
 */
function ChatPicture({ id, name, chat }: { id: string; name: string; chat: AssistantScreen }) {
  const image = CHAT_PICTURES[id];
  if (!image) throw new Error(`No picture of a chat in ${name}: add chat-${id}.webp to pictures.ts.`);
  // Never enlarge the original chat beyond half its capture width.
  const own = Math.round(image.width / 2);
  // A tall chat keeps the 34rem cap at xl too, so at a larger browser font it does not shrink there (bundle B's review).
  const wide = image.width > image.height ? `${own}px` : `min(34rem, ${own}px)`;
  return (
    <figure className="m-0 mt-3 w-full max-w-(--chat-width)" style={{ '--chat-width': wide } as CSSProperties}>
      <FullSize image={image}>
        <Image src={image} alt={chat.alt} width={Math.round(image.width / 2)} height={Math.round(image.height / 2)} unoptimized className="h-auto w-full rounded-panel shadow-lift" />
      </FullSize>
      <figcaption className="mt-3 text-xs text-muted-foreground">
        {`A different example from our ${name} test on ${checkedWords(chat.takenOn)}. `}
        <ZoomLink image={image} what="chat" />
      </figcaption>
    </figure>
  );
}

/**
 * One step in the form you copy and see (Register 10 Dec, 9): its number, a short title, then the one thing to look at
 * or copy, and one line. Every label is the assistant's own as its walk showed it. Every picture is a real capture:
 * the assistant's form with its fields marked, and Builtiz's own screen (docs/design-system.md: never a chat or a
 * screen drawn as if real).
 */
function ConnectItem({ step, number, id, name }: { step: ConnectStep; number: number; id: string; name: string }) {
  return (
    <li className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-4 border-t border-input-edge/30 py-6 first:border-t-0 first:pt-0">
      <span aria-hidden="true" className="text-display font-extrabold tabular-nums">
        {number}
      </span>
      <div className="min-w-0">
        <h3 className="text-title font-semibold">
          {/* The big number is hidden from screen readers, so they hear it here, as "Copy the Server URL, step 1" names it. */}
          <span className="sr-only">{`Step ${number}. `}</span>
          {step.title}
        </h3>
        <StepBody step={step} number={number} />
        {(step.see || step.prints || step.kind === 'allow' || (step.kind === 'path' && step.picture)) ? (
          <Hint title={`Check step ${number}`}>
            {step.kind === 'path' && step.picture ? <FormPicture id={id} name={name} picture={step.picture} /> : null}
            {step.kind === 'allow' ? <AllowPicture id={id} /> : null}
            {step.prints ? <samp className="mt-2 block border-l-2 border-input-edge pl-3 font-mono text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{step.prints}</samp> : null}
            {step.see ? <p className={`mt-2 ${LEAD}`}>{wordsWithCode(step.see)}</p> : null}
          </Hint>
        ) : null}
      </div>
    </li>
  );
}

/** What a step shows under its title, by kind; a new kind does not build until it is drawn here. */
function StepBody({ step, number }: { step: ConnectStep; number: number }) {
  switch (step.kind) {
    case 'path':
      return (
        <>
          <p className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-2">
            <span className={STEP}>{`${step.where} `}</span>
            {/* "›" ends the label before it, so a path that wraps on a phone starts each line with a label. */}
            {step.path.map((place, index) => (
              <span key={index} className="inline-flex items-center gap-1.5">
                <Label>{place}</Label>
                {index < step.path.length - 1 ? (
                  <>
                    <span aria-hidden="true" className="text-muted-foreground">›</span>
                    <span className="sr-only"> then </span>
                  </>
                ) : null}
              </span>
            ))}
          </p>
          {step.fields.length > 0 ? (
            <dl className="mt-4 flex flex-col divide-y divide-input-edge/30 rounded-lg bg-card shadow-card">
              {step.fields.map((field) => (
                <div key={field.label} className="grid gap-x-4 gap-y-1 px-3.5 py-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:items-center">
                  <dt className="text-body font-semibold text-ink-secondary">{field.label}</dt>
                  <dd className="min-w-0 text-body">
                    {field.copy ? (
                      <CopyText kind="address" text={field.value} what={`the ${field.label}, step ${number}`} inCard />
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
      // Show terminal output separately in the optional step check.
      return (
        <>
          <p className={`mt-2 ${STEP}`}>{wordsWithCode(step.line)}</p>
          <CopyText kind="command" text={step.command} what={`the command, step ${number}`} />
        </>
      );
    default: {
      const unknown: never = step;
      throw new Error(`No drawing for the step ${JSON.stringify(unknown)}`);
    }
  }
}

/** The assistant's own form, with the fields the card above names marked (Register 10 Dec, 10). */
function FormPicture({ id, name, picture }: { id: string; name: string; picture: AssistantScreen }) {
  const image = FORM_PICTURES[id];
  if (!image) throw new Error(`No picture of ${possessive(name)} form: add form-${id}.webp to pictures.ts.`);
  return (
    // Under 448 px it leaves the step's indent, as the Allow screen does; it is still wide, so a tap opens it to zoom in.
    <figure className="m-0 mt-5 w-full max-w-[min(30rem,var(--own))] max-[28rem]:-ml-14 max-[28rem]:w-[calc(100%+3.5rem)]" style={{ '--own': `${Math.round(image.width / 2)}px` } as CSSProperties}>
      <FullSize image={image}>
        <Image src={image} alt={picture.alt} width={Math.round(image.width / 2)} height={Math.round(image.height / 2)} unoptimized className="h-auto w-full rounded-panel" />
      </FullSize>
      <figcaption className="mt-2 text-xs text-muted-foreground">
        {`${possessive(name)} form on ${checkedWords(picture.takenOn)}, with the fields to fill marked. `}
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

function AllowPicture({ id }: { id: string }) {
  // The page does not build without the picture: a step that names Builtiz's screen must show it.
  const picture = ALLOW_PICTURES[id];
  const alt = captureList.captures.find((one) => one.id === `allow-${id}`)?.alt;
  if (!picture || !alt) throw new Error(`No picture of Builtiz's Allow screen for ${id}: add allow-${id} to site-captures.json and pictures.ts.`);
  return (
    <figure className="m-0 mt-5 w-full max-w-[min(var(--container-card),var(--own))] max-[28rem]:-ml-14 max-[28rem]:w-[calc(100%+3.5rem)]" style={{ '--own': `${Math.round(picture.width / 2)}px` } as CSSProperties}>
      {/* Cropped below the choices, so the edge fades: the rest of the screen and its Allow button are not shown. */}
      <Image src={picture} alt={alt} width={Math.round(picture.width / 2)} height={Math.round(picture.height / 2)} unoptimized className="h-auto w-full [mask-image:linear-gradient(to_bottom,black_80%,transparent)]" />
      <figcaption className="mt-1 text-xs text-muted-foreground">{id === 'codex' ? 'With “Drafts only”, Codex can’t schedule or post.' : 'This example shows the default. Choose “Drafts only” for this guide.'}</figcaption>
    </figure>
  );
}

/**
 * What can go differently from the steps, and what to do (Register 10 Dec, 10): a list of pairs, what happens over
 * what to do on a phone, side by side from 640 px, as the fields card is. At 15 px, the size of words inside a card on
 * this page; the column names stay at 13 px.
 */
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

function TryItPart({ tryIt, id, name, chat, approvalsHref }: { tryIt: TryIt; id: string; name: string; chat?: AssistantScreen; approvalsHref: string | null }) {
  return (
    <section aria-labelledby="first-draft" className={`${styles.paper} min-w-0 max-w-[44rem] rounded-3xl p-5 sm:p-7`}>
      <h2 id="first-draft" className={`scroll-mt-28 ${H2}`}>Save your first draft</h2>
      <p className="mt-2 text-lead text-ink-secondary">Try this without a social account.{id !== 'codex' ? <> With “Drafts only”, {name} can’t schedule or post.</> : null}</p>
      <p className={`mt-5 ${STEP}`}>{wordsWithCode(tryIt.line)}</p>
      <CopyText kind="message" text={tryIt.prompt} what="the message to send" />
      {tryIt.asks ? <p className="mt-4 text-lead">{wordsWithCode(tryIt.asks)}</p> : null}
      <p className={`mt-5 border-t border-input-edge/30 pt-4 ${STEP}`}>
        Once {name} confirms it saved the draft, open {approvalsHref ? <TextLink href={approvalsHref}>Approvals</TextLink> : 'Approvals'} in Builtiz to review it.
      </p>
      {id === 'codex' ? (
        <div className="mt-5 border-t border-input-edge/30 pt-4">
          <h3 className="text-title">Ready to schedule?</h3>
          <p className="mt-2 text-lead leading-6">With scheduling enabled, tell Codex which connected account to use and when to post. Check the text, account and time before you confirm.</p>
        </div>
      ) : null}
      {chat ? <Hint title={`See a sample ${name} chat`}><ChatPicture id={id} name={name} chat={chat} /></Hint> : null}
    </section>
  );
}
