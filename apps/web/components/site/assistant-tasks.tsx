import Image from 'next/image';
import { ChevronDown } from 'lucide-react';
import { StoryCopy } from './story-example-panel';
import styles from './story-example.module.css';

const tasks = [
  {
    id: 'voice', art: 'draft', title: 'Write in your brand voice',
    note: 'In Settings under AI assistants, open Brand voice to include a sample in a request. You choose which words to share.',
    prompt: 'Use this example for tone only: “Grab a book and join us for coffee.” Announce that our library now opens on Sundays. Keep the wording friendly and short. Leave it in chat.',
  },
  {
    id: 'follow-up', art: 'approval', title: 'Turn a published post into a follow-up',
    note: 'In Analytics, choose a delivered post. Open Draft a follow-up, then Rewrite with AI to copy the original wording with your request.',
    prompt: 'We announced Sunday hours last week. Write a fresh reminder for LinkedIn and Bluesky. Keep the facts unchanged and ask me for any missing details. Don’t save, schedule or post.',
  },
  {
    id: 'weekly', art: 'templates', title: 'Use a saved template',
    note: 'Allow template and account group access in Settings first.',
    prompt: 'Use my weekly update template in Builtiz. We fixed slow exports and added dark mode. Save a draft for review in Approvals. Don’t schedule or post.',
  },
  {
    id: 'reuse', art: 'media', title: 'Reuse a photo',
    note: 'You can review the photo in Builtiz if it’s still available.',
    prompt: 'Find the photo from my last Builtiz post about our photo walk. Share its saved description if available and a link to review it in Builtiz. Wait for my confirmation before reusing it in a new draft. Don’t schedule or post.',
  },
  {
    id: 'group', art: 'groups', title: 'Check an account group',
    note: 'Allow template and account group access in Settings first.',
    prompt: 'List the accounts in my saved Launch group in Builtiz. Flag any I can’t use. Show me the destinations before you draft anything.',
  },
  {
    id: 'times', art: 'calendar', title: 'Check posting times',
    note: 'This checks for posts in the same minute. It doesn’t reserve a time.',
    prompt: 'Check my Builtiz accounts for posts scheduled next Tuesday at 9 am or 11 am, London time. Tell me which accounts have a conflict at each time. Don’t schedule anything.',
  },
  {
    id: 'delivery', art: 'approval', title: 'Check a delivery',
    note: 'Ask in the chat where you scheduled the post so your assistant can find the request.',
    prompt: 'Check the last post we scheduled in this chat. Use the submission ID from Builtiz. Show the result for each account. Keep unconfirmed results separate from failures. Don’t retry or post again.',
  },
];

export function AssistantTasks() {
  return (
    <section className={styles.tasks} aria-labelledby="tasks-title">
      <div>
        <h2 id="tasks-title" className={styles.heading}>What else can I ask?</h2>
        <p>Choose a task, copy the request and change the details in your connected assistant.</p>
      </div>
      <div>
        {tasks.map(({ id, art, title, prompt, note }) => (
          <details key={id} name="assistant-task" className={styles.task}>
            <summary>
              <Image src={`/brand/story/${art}.svg`} alt="" width={54} height={46} unoptimized />
              {title}
              <ChevronDown size={19} aria-hidden="true" />
            </summary>
            <div id={id}>
              <p id={`task-prompt-${id}`}>{prompt}</p>
              <small>{note}</small>
              <StoryCopy textId={`task-prompt-${id}`} text={prompt} what={`to ${title.toLowerCase()}`} label="Copy prompt" />
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
