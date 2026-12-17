import type { Metadata } from 'next';
import { Question, Questions } from '@/components/site/questions';
import { TextLink } from '@/components/site/text-link';
import { ProfileKit } from '@/components/site/profile-kit';
import { ProfileImages } from '@/components/site/profile-images';
import { H2_REFERENCE, LEAD, STANDALONE_LINK } from '@/components/site/site-pieces';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { pageMetadata, siteMap } from '@/lib/site-map';
import { jsonLd, toolStructuredData } from '@/lib/site-structured-data';

const href = '/tools/social-media-bio-generator';
export const metadata: Metadata = pageMetadata(href);
const { siteHost } = readSiteSettings(process.env);
const skills = [
  ['builtiz-bios', 'Write profile bios', 'Adapt your story to each network, in the languages you choose.', 'Write an English LinkedIn headline and a Spanish Instagram bio for my Sunday photo walks.'],
  ['builtiz-repurpose', 'Turn one update into posts', 'Write a short announcement for your feed and a more personal message for your community.', 'Our walk starts at 9 on Sunday. Invite newcomers on Bluesky and remind our Discord group.'],
];

export default function ProfileKitPage() {
  const pages = siteMap();
  return (
    <article className="space-y-12 pt-8 pb-20 sm:space-y-16 sm:pt-12">
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(toolStructuredData(siteOrigin(siteHost), href)) }} /> : null}
      <div>
        <header>
          <p className="text-lead font-semibold text-ink-secondary">Free Profile Kit</p>
          <h1 className="mt-2 text-hero-phone font-extrabold sm:text-hero">Social media bio generator</h1>
          <p className={`mt-4 max-w-[42rem] ${LEAD}`}>Turn your details into a bio for each network. Edit, copy and paste it yourself. No sign-up needed.</p>
          <nav aria-label="Profile Kit" className="mt-3 flex flex-wrap gap-x-6 text-lead">
            <a className={STANDALONE_LINK} href="#bios">Write bios</a>
            <a className={STANDALONE_LINK} href="#pictures">Crop pictures</a>
            <a className={STANDALONE_LINK} href="#skills">Free AI skills</a>
          </nav>
        </header>
        <noscript>Turn on JavaScript to edit bios and crop pictures. You can still download both skills below.</noscript>
        <ProfileKit />
      </div>
      <ProfileImages />
      <section id="skills" className="scroll-mt-24">
        <h2 className={H2_REFERENCE}>Free AI skills</h2>
        <p className={`mt-2 max-w-[42rem] ${LEAD}`}>Upload the ZIP if your assistant accepts skills. Otherwise, unzip it and paste the text from SKILL.md into a chat. Then tell your assistant what to write.</p>
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {skills.map(([id, title, description, example]) => (
            <div key={id} className="flex flex-col items-start rounded-2xl bg-card p-6 shadow-card">
              <h3 className="text-step font-semibold">{title}</h3>
              <p className={`mt-2 mb-4 flex-1 ${LEAD}`}>{description}</p>
              <p className="mb-4 rounded-xl bg-background p-4 text-lead">“{example}”</p>
              <a className={STANDALONE_LINK} href={`/downloads/${id}.zip`} download>Download ZIP<span className="sr-only"> for {title}</span></a>
            </div>
          ))}
        </div>
        <p className="mt-4 text-lead text-ink-secondary">Use your existing AI plan. Builtiz charges no extra AI fee. Your assistant’s usage limits still apply.</p>
        {pages.some(page => page.href === '/assistants') && (
          <a className={`mt-4 ${STANDALONE_LINK}`} href="/assistants">Use your AI assistant with Builtiz</a>
        )}
      </section>
      <section aria-labelledby="questions" className="grid gap-5 border-t border-input-edge/40 pt-7 lg:grid-cols-[1fr_2fr]">
        <h2 className={H2_REFERENCE} id="questions">Questions</h2>
        <Questions flush>
          <Question q="How does it write my bios?">
            Builtiz arranges your words to suit each profile. A short description may look the same on several networks.
            To rewrite or translate an edited bio, paste that bio into your AI chat and ask for the change.
          </Question>
          <Question q="Will my bio fit?">
            The lengths are writing suggestions. Check the final count in each network’s editor, especially if you use emoji or links.
          </Question>
          <Question q="Does Builtiz update my profile?">
            No. Your text and pictures stay in your browser until you copy or download them.
            You choose what to share.
            {pages.some(page => page.href === '/networks') && <> For scheduling posts, <TextLink href="/networks">see supported networks</TextLink>.</>}
          </Question>
        </Questions>
      </section>
    </article>
  );
}
