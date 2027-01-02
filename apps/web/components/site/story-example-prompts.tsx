'use client';

import { draftChatInstruction } from '@/lib/assistant-step';
import { NetworkIcon } from '@/components/network-mark';
import type { StoryContentProps, StoryNetwork } from './story-example-panel';
import { StoryCopy } from './story-example-panel';
import styles from './story-example.module.css';

type Prompt = { id: string; title: string; networks: StoryNetwork['network'][]; text: string; label: string };

const prompts: Prompt[] = [
  {
    id: 'release', title: 'Launch a feature', networks: ['linkedin', 'bluesky'],
    text: 'We’ve added offline writing. Draft a LinkedIn post for people who work on trains and a shorter Bluesky post asking what they’d write offline. Save both in Builtiz for review. Don’t schedule or post.',
    label: 'Drafts only',
  },
  {
    id: 'community', title: 'Invite a community', networks: ['discord', 'telegram'],
    text: 'Draft a reminder for Friday’s 4 pm London time Q&A. Invite Discord members to leave questions in the channel and ask Telegram subscribers to bring a topic. Save both in Builtiz. Don’t schedule or post.',
    label: 'Drafts only',
  },
  {
    id: 'plan', title: 'Plan a release', networks: ['linkedin', 'x'],
    text: 'Prepare my release draft in Builtiz for LinkedIn and X next Tuesday at 9 am New York time. Show the date, time zone, wording, attachments and accounts. Wait for my approval before scheduling.',
    label: 'Scheduling access · X plan',
  },
];

export function StoryPromptLibrary({ assistant, networks, paidAvailable }: StoryContentProps) {
  const available = prompts.filter((prompt) => prompt.networks.every((network) => networks.some((item) => item.network === network)));
  const chat = draftChatInstruction(assistant?.id);
  const how = chat
    ? `Copy a starting point, change the details, ${chat} and send it.`
    : `Copy a starting point, change the details and send it to ${assistant?.name ?? 'your assistant'} with Builtiz connected.`;
  if (!available.length) return null;
  return (
    <section id="prompts" aria-labelledby="story-prompts-title" className={styles.librarySection}>
      <h2 id="story-prompts-title" className={styles.heading}>What should I ask {assistant?.name ?? 'my assistant'}?</h2>
      <p className={styles.lead}>{how}</p>
      <div className={styles.library}>
        {available.map(({ id, title, networks: marks, text, label }) => (
          <article key={id} id={id} className={styles.promptCard}>
            <div className={styles.mini}>{marks.map((network) => <NetworkIcon key={network} network={network} className="size-6" />)}</div>
            <h3>{title}</h3>
            <p>{text}</p>
            <div className={styles.bottom}>
              <small>{id === 'plan' && !paidAvailable ? 'Scheduling access · X paid plan unavailable' : label}</small>
              <StoryCopy text={text} what={`prompt to ${title.toLowerCase()}`} />
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
