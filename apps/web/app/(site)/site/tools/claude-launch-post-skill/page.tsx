import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { NetworkIcon } from '@/components/site/network-icon';
import { Question, Questions } from '@/components/site/questions';
import { H2_REFERENCE, LEAD, STANDALONE_LINK, STEP } from '@/components/site/site-pieces';
import { SkillDownload, SkillInstructions } from '@/components/site/skill-actions';
import { TEXT_LINK } from '@/components/site/text-link';
import { Button } from '@/components/ui/button';
import { ASSISTANTS } from '@/lib/site-assistants';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { LAUNCH_FACTS, LAUNCH_FOLLOW_UP, LAUNCH_POSTS } from '@/lib/site-launch-skill';
import launchSkill from '@/lib/site-launch-instructions.json';
import { pageMetadata, siteMap } from '@/lib/site-map';
import { jsonLd, toolStructuredData } from '@/lib/site-structured-data';

const href = '/tools/claude-launch-post-skill';
export const metadata: Metadata = pageMetadata(href);
const { siteHost } = readSiteSettings(process.env);

/** The name as the list of assistants gives it. */
const claude = ASSISTANTS.find(({ id }) => id === 'claude')!.name;

const POST = 'mt-3 text-lead leading-6 max-w-[34rem] whitespace-pre-line [overflow-wrap:anywhere]';

function Post({ title, mark, children }: { title: string; mark?: ReactNode; children: string }) {
  return (
    <article className="min-w-0 rounded-2xl bg-card p-6 shadow-card">
      <h3 className="flex items-center gap-2 text-title font-semibold">{mark}{title}</h3>
      <p className={POST}>{children}</p>
    </article>
  );
}

/** Layout A (29 Dec 2026): what the skill writes comes first, then how to add it. */
export default function LaunchPostSkillPage() {
  const pages = new Set(siteMap().map((page) => page.href));
  return (
    <article className="pt-8 pb-20 sm:pt-12 lg:pb-28">
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(toolStructuredData(siteOrigin(siteHost), href)) }} /> : null}
      <header className="max-w-[46rem]">
        <h1 className="text-hero-phone text-balance sm:text-hero">Launch post skill for {claude}</h1>
        <p className={`mt-4 max-w-[42rem] ${LEAD}`}>Tell {claude} what you shipped. Get a different post for Bluesky, X and LinkedIn, and a follow-up for next week.</p>
        <Button asChild size="hero" className="mt-5 shadow-main">
          <SkillDownload name="builtiz-launch-posts" data-main="">Download the skill</SkillDownload>
        </Button>
        <p className="mt-3 text-lead font-medium text-ink-secondary">Free. No Builtiz account needed.</p>
      </header>

      <section aria-labelledby="sample" className="mt-16 sm:mt-20">
        <h2 id="sample" className={H2_REFERENCE}>See what it writes</h2>
        <p className={`mt-2 ${LEAD}`}>This is a real Builtiz launch. Your posts will use your own facts.</p>
        <div className="mt-5 grid items-start gap-4 lg:grid-cols-2 lg:gap-6">
          <div className="grid min-w-0 gap-4 lg:gap-6">
            <div className="min-w-0 rounded-2xl bg-card p-6 shadow-card">
              <h3 className="text-title font-semibold">You give {claude} the facts</h3>
              <div className="mt-3 rounded-xl bg-background p-4"><p className="max-w-[34rem] text-lead leading-6 [overflow-wrap:anywhere]">{LAUNCH_FACTS}</p></div>
            </div>
            <Post title="Bluesky" mark={<NetworkIcon network="bluesky" className="size-5" />}>{LAUNCH_POSTS.bluesky}</Post>
            <Post title="X" mark={<NetworkIcon network="x" className="size-5" />}>{LAUNCH_POSTS.x}</Post>
          </div>
          <div className="grid min-w-0 gap-4 lg:gap-6">
            <Post title="LinkedIn" mark={<NetworkIcon network="linkedin" className="size-5" />}>{LAUNCH_POSTS.linkedin}</Post>
            <Post title="One week later">{LAUNCH_FOLLOW_UP}</Post>
          </div>
        </div>
      </section>

      <div className="mt-16 grid items-start gap-4 sm:mt-20 lg:grid-cols-2 lg:gap-6">
        <section aria-labelledby="add" className="min-w-0 rounded-2xl bg-card p-6 shadow-card sm:p-8">
          <h2 id="add" className={H2_REFERENCE}>Add it to {claude}</h2>
          <ol className={`mt-4 list-decimal space-y-3 pl-6 ${STEP}`}>
            <li><SkillDownload name="builtiz-launch-posts" className={TEXT_LINK}>Download the skill</SkillDownload>. Keep it as a ZIP file.</li>
            <li>In {claude}, open “Plugins”, press “Add”, then choose “Upload plugin”.</li>
            <li>Choose the ZIP file you downloaded.</li>
            <li>Start a chat: “Write launch posts for my new release.” Then share your facts.</li>
          </ol>
          <p className="mt-5 max-w-[34rem] text-lead leading-6 text-ink-secondary">If you see “Customize” instead of “Plugins”, open “Skills” there, press “+”, then “Create skill”, then “Upload a skill”.</p>
          <p className="mt-3 max-w-[34rem] text-lead leading-6 text-ink-secondary">Can’t use it? In {claude}’s settings, open “Capabilities” and turn on “Code execution and file creation”. Your settings may say “Create and edit files”.</p>
        </section>
        <section aria-labelledby="other" className="min-w-0 rounded-2xl bg-card p-6 shadow-card sm:p-8">
          <h2 id="other" className={H2_REFERENCE}>Using another assistant?</h2>
          <p className={`mt-2 ${LEAD}`}>Copy the instructions and paste them into a new chat. Then share your facts.</p>
          <SkillInstructions text={launchSkill.instructions} />
        </section>
      </div>

      <section aria-labelledby="questions" className="mt-16 grid gap-5 border-t border-input-edge/30 pt-12 sm:mt-20 lg:grid-cols-[1fr_2fr] lg:gap-10">
        <h2 id="questions" className={H2_REFERENCE}>Questions</h2>
        <Questions flush>
          <Question q={`Does the free ${claude} plan work?`}>Yes. {claude} lets you add skills on every plan. Your plan’s usage limits still apply.</Question>
          <Question q="Does the skill post for me?">No. It writes the text and you copy it. It never signs in to your accounts.</Question>
          <Question q="Will it make up facts?">It is told to use only what you share, and to ask when something is missing. Read each post before you use it.</Question>
          <Question q="Can it write my Show HN post?">No. Hacker News asks people not to post generated text. Write that one yourself.</Question>
          <Question q="Does Builtiz see my facts?">No. You share them with your assistant, not with Builtiz.</Question>
        </Questions>
      </section>

      <nav aria-labelledby="next" className="mt-16 border-t border-input-edge/30 pt-12 sm:mt-20">
        <h2 id="next" className={H2_REFERENCE}>Before you post</h2>
        <ul className="mt-3 flex flex-col gap-x-8 text-title sm:flex-row sm:flex-wrap">
          <li><Link className={STANDALONE_LINK} href="/tools/social-post-checker">Check each post’s length</Link></li>
          <li><Link className={STANDALONE_LINK} href="/use-cases#launch">See launch post examples</Link></li>
          {pages.has('/assistants/claude') ? <li><Link className={STANDALONE_LINK} href="/assistants/claude">Use {claude} with Builtiz</Link></li> : null}
        </ul>
      </nav>
    </article>
  );
}
