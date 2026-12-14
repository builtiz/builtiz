import type { Metadata } from 'next';
import type { CSSProperties, ReactNode } from 'react';
import Image, { getImageProps, type StaticImageData } from 'next/image';
import Link from 'next/link';
import { Eye } from 'lucide-react';
import { notFound } from 'next/navigation';
import { AssistantLogo } from '@/components/site/assistant-logo';
import { wordsWithCode } from '@/components/command-words';
import { CopyText } from '@/components/site/copy-text';
import { serverAddress } from '@/lib/assistants';
import { accountLine, approvalsHref, ASSISTANT_CAN, ASSISTANT_PAGES, connectCount, connectWith, DISCONNECT_IN_BUILTIZ, DRAFT_ANSWER, faqWith, leadCopy, type AssistantScreen, type ConnectStep, type Fix, type TryIt } from '@/lib/site-assistant-pages';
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

/**
 * An AI assistant's own page (builtiz.com/assistants/{id}, docs/site-guide.md "AI assistant"): how to connect Builtiz
 * to it, in its own words and commands, prompts to try, what to do when a step looks different, what it can do there,
 * its limits, how to disconnect, and questions (the order since Register 13 Dec, 4). Drawn only while the assistant is shown (tested on the real assistant within 90 days,
 * lib/site-assistants.ts); any other address under /assistants answers the site's not-found.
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


const H2 = 'text-display font-extrabold tracking-[-0.02em] sm:text-heading';
const LEAD = 'text-title leading-7 text-ink-secondary';
/** A step reads in ink: `LEAD` with `text-foreground` added drew grey, as the stylesheet puts the grey later. */
const STEP = 'text-title leading-7 text-foreground';
const BULLET = `relative pl-5 ${LEAD} before:absolute before:top-[0.7rem] before:left-0 before:size-1.5 before:rounded-full before:bg-ink-secondary/60`;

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
  const count = connectCount(assistant);
  const faq = faqWith(page.faq, address);
  const lead = leadCopy(connect, address);
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  const account = accountLine({ prelaunch });
  const approvals = approvalsHref({ prelaunch, appUrl: settings.appUrl });

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(assistantPageStructuredData(siteOrigin(siteHost), assistant)) }} /> : null}
      {/* A long file path in a step (~/.config/devin/mcp_config.json) breaks rather than widens the page on a phone. */}
      <article className="pt-8 pb-20 [overflow-wrap:break-word] sm:pt-12 lg:pb-28">
        {/*
          Every page opens the same way (Register 13 Dec, 2): the logo, the title, the lead and one Copy, with Approvals,
          where a draft waits, beside them from 1024 px, so the steps start in the first screen. The words first, then
          the picture: a screen reader and the keyboard meet the lead before it. A phone has the same order, stacked.
          32 px between them below 1280 px, so "Builtiz in Claude Code" stays on one line at 1024 and its step 1 in the
          first screen.
        */}
        <div className={picture ? 'flex flex-col gap-10 lg:flex-row lg:items-start lg:gap-8 xl:gap-10' : undefined}>
          <header className={picture ? 'max-w-[44rem] lg:min-w-0 lg:flex-1' : 'max-w-[44rem]'}>
            <p className="text-body font-semibold text-ink-secondary">
              <Link href={ASSISTANTS_HREF} className="inline-flex min-h-11 items-center underline underline-offset-4">
                AI assistants
              </Link>
            </p>
            {/* Its maker's logo above the name, as its row on /assistants shows it (Register 10 Dec, 7). */}
            <div className="mt-3">
              <AssistantLogo id={assistant.id} size="page" />
            </div>
            <h1 className="mt-5 text-hero-phone font-extrabold sm:text-hero">{`Builtiz in ${assistant.name}`}</h1>
            <p className={`mt-5 max-w-[36rem] ${LEAD}`}>{page.lead}</p>
            {/* Before launch, that the steps need an account no one can make yet, before step 1, with no date (Register
                13 Dec, 5); gone once sign-ups open. */}
            <ClosedLine />
            {/* For someone who has added an MCP server before: the address first, so they need not read on (Register 10
                Dec, 10 (1)). A terminal assistant's first command instead, and its address after "Try it" (12 Dec, 7):
                what a person copies first there is what they run, and a second Copy box above the steps crowds a phone. */}
            {lead?.kind === 'command' ? (
              <div className="mt-5 max-w-[36rem]">
                <p className="text-body font-semibold">{`Step 1 of ${count}: run this in your terminal.`}</p>
                <CopyText kind="command" text={lead.text} what="the command that adds Builtiz" />
              </div>
            ) : lead ? (
              <div className="mt-5 max-w-[36rem]">
                <p className="text-body font-semibold">Added an MCP server before? Here is Builtiz's address.</p>
                <CopyText kind="address" text={lead.text} what="Builtiz's address" />
              </div>
            ) : null}
            <p className="mt-3 max-w-[36rem] text-body text-muted-foreground">
              {`Last tested in ${assistant.name} on `}
              <time dateTime={assistant.lastTested!}>{checkedWords(assistant.lastTested!)}</time>
              {`. What ${assistant.name} itself needs comes from ${possessive(assistant.name)} help page, read on `}
              <time dateTime={assistant.source.readOn}>{checkedWords(assistant.source.readOn)}</time>.
            </p>
          </header>
          {picture ? (
            // The page's first picture, in the first screen from 1024 px, so it loads first. 45% of the row below 1280 px, so
            // Claude Code's command keeps to two lines at 1024 and its step 1 stays in the first screen there.
            <ApprovalsPicture id={assistant.id} wide={picture} alt={pictureAlt} caption={`Approvals in Builtiz, where a draft from ${assistant.name} waits for you. Sample draft.`} />
          ) : null}
        </div>

        <section aria-labelledby="connect" className="mt-12 max-w-[48rem] lg:mt-8">
          <h2 id="connect" className={H2}>
            {`Connect in ${count} ${count === 1 ? 'step' : 'steps'}`}
          </h2>
          {connect ? (
            <>
              {/* A step can fail before "Try it": the way to the fixes is here too, not only at the end (Register 10 Dec, 10). */}
              {connect.fixes?.length ? (
                <p className={`mt-3 ${LEAD}`}>
                  {'If a step looks different, '}
                  <TextLink href="#different">see what to do</TextLink>.
                </p>
              ) : null}
              <ol role="list" className="mt-6 flex flex-col">
                {connect.steps.map((step, index) => (
                  <ConnectItem key={step.title} step={step} number={index + 1} id={assistant.id} name={assistant.name} />
                ))}
              </ol>
              <TryItPart tryIt={connect.tryIt} id={assistant.id} name={assistant.name} chat={connect.chat} toFixes={(connect.fixes?.length ?? 0) > 0} approvalsHref={approvals} />
              {lead?.kind === 'command' ? (
                <div className="mt-6 border-t border-input-edge/30 pt-6 pl-14">
                  <p className="text-body font-semibold">Adding Builtiz another way? Here is Builtiz's address.</p>
                  <CopyText kind="address" text={address} what="Builtiz's address" />
                </div>
              ) : null}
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

        {/* What to ask comes next, for the person whose steps worked; what to do when one did not, after it (Register 13
            Dec, 4). */}
        <Block id="prompts" title="Things to ask" lines={page.prompts} />
        {connect?.fixes?.length ? <Fixes fixes={connect.fixes} /> : null}

        <Block id="can" title={`What ${assistant.name} can do`} lines={ASSISTANT_CAN} />
        <Block id="limits" title={`What ${assistant.name} needs`} lines={[account, ...page.limits]} />
        <Block id="disconnect" title="How to disconnect" lines={[DISCONNECT_IN_BUILTIZ, page.disconnect]} />

        <section aria-labelledby="questions" className="mt-16 max-w-[48rem] border-t border-input-edge/30 pt-12">
          <h2 id="questions" className={H2}>
            Questions
          </h2>
          <dl className="mt-6 flex flex-col divide-y divide-input-edge/30">
            {faq.map((item) => (
              <div key={item.q} className="py-5 first:pt-0">
                <dt className="text-title font-semibold">{wordsWithCode(item.q)}</dt>
                <dd className={`mt-2 ${LEAD}`}>
                  {wordsWithCode(item.a)}
                  {/* Settings lines keep their lines with Copy, so `url = "…"` never breaks after its `=` on a phone. */}
                  {item.lines ? <CopyText kind="lines" text={item.lines} what="the settings lines" /> : null}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </article>
    </>
  );
}

function Block({ id, title, lines }: { id: string; title: string; lines: readonly string[] }) {
  return (
    <section aria-labelledby={id} className="mt-16 max-w-[48rem] border-t border-input-edge/30 pt-12">
      <h2 id={id} className={H2}>
        {title}
      </h2>
      <ul className="mt-6 flex flex-col gap-3">
        {lines.map((line) => (
          <li key={line} className={BULLET}>
            {wordsWithCode(line)}
          </li>
        ))}
      </ul>
    </section>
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
  // Its caption says it shows another message than the one to send above it; the sentence before it already says the
  // assistant words its answer its own way.
  // Never drawn past its own half size (`--chat-own`), at any width (#141's review: Claude Code's at 114% from 640 px).
  // Under that, 34rem, large enough to read ChatGPT's text at 1280; from 1280 px a wide chat (Claude's) draws at its
  // own half size, so its words are not drawn smaller than ChatGPT's.
  const own = Math.round(image.width / 2);
  // A tall chat keeps the 34rem cap at xl too, so at a larger browser font it does not shrink there (bundle B's review).
  const wide = image.width > image.height ? `${own}px` : `min(34rem, ${own}px)`;
  return (
    // It loads as it nears the screen, below the steps. On a phone it leaves "Try it"'s indent (3.5rem, which lines up
    // with step numbers "Try it" has none of), so it is drawn the width of the page's column, as it was in the opening.
    <figure className="m-0 mt-3 -ml-14 w-[calc(100%+3.5rem)] max-w-(--chat-own) sm:ml-0 sm:w-full sm:max-w-[min(34rem,var(--chat-own))] xl:max-w-(--chat-width)" style={{ '--chat-width': wide, '--chat-own': `${own}px` } as CSSProperties}>
      <FullSize image={image}>
        <Image src={image} alt={chat.alt} width={Math.round(image.width / 2)} height={Math.round(image.height / 2)} unoptimized className="h-auto w-full rounded-panel shadow-lift" />
      </FullSize>
      <figcaption className="mt-3 text-xs text-muted-foreground">
        {`Another message, from our test in ${name} on ${checkedWords(chat.takenOn)}, drafting posts for Builtiz itself. `}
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
        <StepBody step={step} number={number} id={id} name={name} />
        {step.see || step.prints ? <SeeLine text={step.see} prints={step.prints} /> : null}
      </div>
    </li>
  );
}

/** What a step shows under its title, by kind; a new kind does not build until it is drawn here. */
function StepBody({ step, number, id, name }: { step: ConnectStep; number: number; id: string; name: string }) {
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
          {step.picture ? <FormPicture id={id} name={name} picture={step.picture} /> : null}
          <p className={`mt-4 ${STEP}`}>{wordsWithCode(step.line)}</p>
        </>
      );
    case 'press':
      return <p className={`mt-2 ${STEP}`}>{wordsWithCode(step.line)}</p>;
    case 'allow': {
      // The page does not build without the picture: a step that names Builtiz's screen must show it.
      const picture = ALLOW_PICTURES[id];
      const alt = captureList.captures.find((one) => one.id === `allow-${id}`)?.alt;
      if (!picture || !alt) throw new Error(`No picture of Builtiz's Allow screen for ${id}: add allow-${id} to site-captures.json and pictures.ts.`);
      return (
        <>
          <p className={`mt-2 ${STEP}`}>{wordsWithCode(step.line)}</p>
          {/* Under 448 px, where the step's column is narrower than the screen (360 px), it leaves the step's indent (3.5rem,
              its number's column), as the chat picture does: 99% of its size at 390 px, 84% in the column (the 13 Dec site
              audit asks 85% or more). */}
          {/* Never past its own size: `max-w-card` alone (22.5rem) drew it at 125% at a 20 px browser font. */}
          <figure className="m-0 mt-5 w-full max-w-[min(var(--container-card),var(--own))] max-[28rem]:-ml-14 max-[28rem]:w-[calc(100%+3.5rem)]" style={{ '--own': `${Math.round(picture.width / 2)}px` } as CSSProperties}>
            {/* Cropped below the choices, so the edge fades: the rest of the screen and its Allow button are not shown. */}
            <Image src={picture} alt={alt} width={Math.round(picture.width / 2)} height={Math.round(picture.height / 2)} unoptimized className="h-auto w-full [mask-image:linear-gradient(to_bottom,black_80%,transparent)]" />
            <figcaption className="mt-1 text-xs text-muted-foreground">{`Part of Builtiz's own screen, where you choose what ${name} may do. Sample account.`}</figcaption>
          </figure>
        </>
      );
    }
    case 'command':
      // The line first, then the command to copy: what it prints is in the line after it (`SeeLine`).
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

/**
 * What shows once a step is done, as the walk saw it, so a person can tell the step worked (Register 10 Dec, 10). An
 * eye in grey, not a green tick: green means done, and this shows before anything is. `prints`, a line a terminal
 * prints, comes first on a line of its own: monospace behind the home page's thin quote rule, as `<samp>` (the output
 * of a program), with no Copy, no prompt and no box, so it reads as a quoted line, never as a terminal drawn as if real.
 */
function SeeLine({ text, prints }: { text?: string; prints?: string }) {
  return (
    <div className={`mt-4 flex items-start gap-2 ${STEP}`}>
      <Eye aria-hidden="true" className="mt-1 size-5 shrink-0 text-ink-secondary" />
      <div className="min-w-0 flex-1">
        <p>
          <span className="font-semibold">You should see:</span>
          {prints ? null : <> {wordsWithCode(text ?? '')}</>}
        </p>
        {prints ? (
          <samp className="mt-2 block border-l-2 border-input-edge/60 py-0.5 pl-4 font-mono text-body leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">{prints}</samp>
        ) : null}
        {prints && text ? <p className="mt-2">{wordsWithCode(text)}</p> : null}
      </div>
    </div>
  );
}

/**
 * What can go differently from the steps, and what to do (Register 10 Dec, 10): a list of pairs, what happens over
 * what to do on a phone, side by side from 640 px, as the fields card is. At 15 px, the size of words inside a card on
 * this page; the column names stay at 13 px.
 */
function Fixes({ fixes }: { fixes: Fix[] }) {
  return (
    <section aria-labelledby="different" className="mt-16 max-w-[48rem] border-t border-input-edge/30 pt-12">
      <h2 id="different" className={H2}>
        If something looks different
      </h2>
      <div className="mt-6 rounded-lg bg-card shadow-card">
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
    </section>
  );
}

/**
 * After the steps: what to send, what the assistant shows first, Builtiz's answer, then the walk's real chat, as what
 * the person will see (Register 13 Dec, 2), and the way to Approvals.
 */
function TryItPart({ tryIt, id, name, chat, toFixes, approvalsHref }: { tryIt: TryIt; id: string; name: string; chat?: AssistantScreen; toFixes: boolean; approvalsHref: string | null }) {
  return (
    // Under the steps' text, past their numbers (2.5rem and a 1rem gap), at every width; only the chat picture leaves it
    // on a phone.
    <div className="border-t border-input-edge/30 pt-6 pl-14">
      <h3 className="text-title font-semibold">Try it</h3>
      <p className={`mt-2 ${STEP}`}>{wordsWithCode(tryIt.line)}</p>
      <CopyText kind="message" text={tryIt.prompt} what="the message to send" />
      {tryIt.asks ? <p className={`mt-4 ${STEP}`}>{wordsWithCode(tryIt.asks)}</p> : null}
      <p className={`mt-4 ${STEP}`}>
        {`Builtiz saves the draft and answers ${name}: "${DRAFT_ANSWER}" ${name} tells you this in its own words. Your draft then waits in `}
        {approvalsHref ? (
          <TextLink href={approvalsHref}>Approvals</TextLink>
        ) : (
          'Approvals'
        )}
        {' in Builtiz.'}
      </p>
      {chat ? (
        <>
          {/* In the steps' own words and eye, so the picture reads as an example of what comes back, not a match to
              check: it shows another message than the one above (its caption says so). */}
          <p className={`mt-4 flex items-start gap-2 ${STEP}`}>
            <Eye aria-hidden="true" className="mt-1 size-5 shrink-0 text-ink-secondary" />
            <span className="font-semibold">You should see something like this:</span>
          </p>
          <ChatPicture id={id} name={name} chat={chat} />
        </>
      ) : null}
      {/* What the walk showed off the main path (a name clash, a card, a note) is in the fixes, else Questions; the steps lead there. */}
      <p className={`mt-4 ${STEP}`}>
        {toFixes ? 'If something looks different, ' : `If ${name} shows something else, `}
        <span className="whitespace-nowrap">
          <TextLink href={toFixes ? '#different' : '#questions'}>{toFixes ? 'see what to do' : 'see Questions'}</TextLink>.
        </span>
      </p>
    </div>
  );
}
