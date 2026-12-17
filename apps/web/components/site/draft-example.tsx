'use client';

import styles from './draft-example.module.css';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import type { sampleTopics } from '@/lib/site-draft-examples';
import { CopyText } from './copy-text';
import { H2_REFERENCE } from './site-pieces';

const subscribe = () => () => {};
const ready = () => true;
const pending = () => false;

/** A worked example. Switching topics only swaps local text. Copy never contacts an assistant. */
export function DraftExample({ topics, bluesky, discord, blueskyMark, discordMark }: {
  topics: ReturnType<typeof sampleTopics>;
  bluesky: string;
  discord: string;
  blueskyMark: ReactNode;
  discordMark: ReactNode;
}) {
  const interactive = useSyncExternalStore(subscribe, ready, pending);
  const [choice, setChoice] = useState(0);
  const topic = topics[choice] ?? topics[0];
  if (!topic) return null;
  const prompt = `${topic.news} Write a ${bluesky} post and a ${discord} message about this. Save both in one Builtiz draft and show me each version. Don’t schedule or post.`;
  return (
    <section id="draft-example" aria-labelledby="sample-heading" className={`${styles.paper} min-w-0 rounded-3xl p-4 sm:p-7 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-center`}>
      <h2 id="sample-heading" className={H2_REFERENCE}>One draft, two versions</h2>
      <fieldset disabled={!interactive} className="mt-3 mb-4 grid grid-cols-2 gap-1 sm:flex sm:flex-wrap sm:gap-2">
        <legend className="sr-only">Choose a sample topic</legend>
        {topics.map((item, index) => (
          <label key={item.name} className="outline-within flex min-h-11 cursor-pointer items-center rounded-full">
            <input className="peer sr-only" type="radio" name="sample-topic" checked={item === topic} onChange={() => setChoice(index)} />
            <span className="w-full rounded-full bg-card px-2.5 py-2 text-center text-body font-semibold shadow-card peer-checked:bg-foreground peer-checked:text-card hover:underline sm:px-4">{item.name}</span>
          </label>
        ))}
      </fieldset>
      <p className="sr-only" role="status">{topic.name} sample for {bluesky} and {discord}</p>
      <div>
        <div className="rounded-2xl rounded-bl-sm bg-foreground px-5 py-4 text-card shadow-card selection:bg-card! selection:text-foreground">
          <span className="text-body font-semibold">Your update</span>
          <p className="mt-1 text-title leading-6">{topic.news}</p>
        </div>
        <div className="relative pt-9">
          <svg aria-hidden="true" viewBox="0 0 280 46" preserveAspectRatio="none" className="absolute top-0 left-[18%] h-9 w-[64%] max-sm:hidden" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M140 0 C135 36 15 0 9 39 M140 0 C145 36 265 0 271 39" strokeDasharray="5 5"/>
            <path d="m2 29 7 11 11-7 M260 33l11 7 7-11"/>
          </svg>
          <p className="absolute inset-x-0 top-2 text-center text-body font-semibold sm:hidden">Your assistant’s versions</p>
          <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
            {([[bluesky, blueskyMark, topic.bluesky], [discord, discordMark, topic.discord]] as const).map(([name, mark, words]) => (
              <div key={name} className="rounded-2xl bg-card p-4 shadow-card sm:mt-2 sm:first:-rotate-1 sm:last:rotate-1">
                <h3 className="flex items-center gap-2 text-title">{mark}{name}</h3>
                <p className="mt-2 text-lead leading-6">{words}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
      <details key={topic.name} className="mt-4">
        <summary className="mx-auto w-fit cursor-pointer rounded-lg px-2 py-3 text-body font-semibold underline underline-offset-4 hover:decoration-2">
          See what to ask your assistant
        </summary>
        <CopyText bubble kind="message" text={prompt} what="the message for your assistant" />
      </details>
      <p className="mt-1 text-center text-body text-ink-secondary">Example only. Nothing is saved or posted.</p>
    </section>
  );
}
