import { ArrowUpRight, LockKeyhole } from 'lucide-react';
import type { ReactNode } from 'react';
import { wordsWithCode } from '@/components/command-words';
import { CopyText } from '@/components/site/copy-text';
import { TEXT_LINK } from '@/components/site/text-link';
import { CHOICES } from '@/lib/assistants';
import { MCP_ALLOW, MCP_CHECK, MCP_REQUIREMENTS, MCP_RESULT, stepWith } from '@/lib/assistant-step';
import { accountLine } from '@/lib/site-assistant-pages';
import { phaseFrom } from '@/lib/site-claims';
import type { Assistant } from '@/lib/site-assistants';
import styles from './setup.module.css';

function Step({ number, title, children, id }: { number: number; title: string; children: ReactNode; id?: string }) {
  return (
    <li id={id} className={styles.step}>
      <h3><span aria-hidden="true" className={styles.number}>{number}</span>{title}</h3>
      <div className={styles.stepBody}>{children}</div>
    </li>
  );
}

/** Shared setup cards. The connection instructions always come from the same records used in Settings. */
export function Setup({ assistant, address }: { assistant?: Assistant; address: string }) {
  const inputs = assistant ? [assistant.step, ...assistant.steps].map((step) => stepWith(step, address))
    : [{ words: 'Add a remote MCP server in your assistant. Paste this address and choose "OAuth" to sign in.', copy: address }];
  const kind = assistant?.method ?? 'address';
  const name = assistant?.name ?? 'Your assistant';
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  const requirements = assistant?.id === 'chatgpt'
    ? 'Check that you can add a custom MCP server in ChatGPT on the web.'
    : assistant?.method === 'command' ? 'Start in a terminal with the assistant installed.' : MCP_REQUIREMENTS;

  return (
    <section id="setup" aria-labelledby="connect-title" className={styles.setup}>
      <div id="connect" className={styles.inner}>
        <header className={styles.header}>
          <h2 id="connect-title">{assistant ? `Connect ${assistant.name} to Builtiz` : 'Connect your AI assistant to Builtiz'}</h2>
          <p>{accountLine({ prelaunch })} {requirements}{' '}<a href="#check" className={TEXT_LINK}>Already connected?</a>{' '}<a href="#questions" className={TEXT_LINK}>Need help?</a></p>
        </header>
        <ol className={styles.steps}>
          <Step number={1} title={assistant ? `Add Builtiz to ${assistant.name}` : 'Copy the Builtiz address'}>
            {assistant?.id === 'chatgpt' ? (
              <a href="https://chatgpt.com/plugins" target="_blank" rel="noopener noreferrer" className={`${styles.officialLink} ${TEXT_LINK}`}>
                Open ChatGPT Plugins <ArrowUpRight aria-hidden="true" className="size-4" /><span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : null}
            {inputs.map(({ words, copy }, index) => (
              <div key={index} className={styles.input}>
                <p>{wordsWithCode(words)}</p>
                {copy ? <CopyText inCard joined showLabel kind={kind} text={copy} what={kind === 'address' ? 'the Builtiz MCP address' : `the ${index ? 'sign-in' : 'setup'} ${kind === 'command' ? 'command' : 'settings'}`} /> : null}
              </div>
            ))}
            {assistant ? (
              <a href={assistant.source.url} target="_blank" rel="noopener noreferrer" className={`${styles.officialLink} ${TEXT_LINK}`}>
                {assistant.name} setup instructions <ArrowUpRight aria-hidden="true" className="size-4" /><span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : null}
          </Step>
          <Step number={2} id="assistant-access" title="Choose what to allow">
            <p>{MCP_ALLOW}</p>
            <div className={styles.permission}>
              <LockKeyhole className={styles.lock} aria-hidden="true" />
              <div>
                <strong>{CHOICES[1].label}</strong>
                <p>New connections start here. {name} can save drafts, but can’t schedule or post. Existing connections keep their permissions.</p>
              </div>
            </div>
            <p><strong>{CHOICES[0].label}</strong> lets your assistant schedule, post and unschedule only on the accounts you select. Builtiz can’t see what you agreed to in chat.</p>
            <p>Both choices let your assistant see connected accounts, read posts and drafts in Builtiz and edit drafts.</p>
            <details className={styles.details}>
              <summary>Access to saved work</summary>
              <div><p>Reading saved templates and account groups is off by default. You can change this separately in Settings under AI assistants.</p></div>
            </details>
          </Step>
        </ol>
        <div id="check" className={styles.check}>
          <div>
            <h3>Check your connection</h3>
            {assistant?.checkHint ? <p>{assistant.checkHint}</p> : <p>Ask your assistant this question.</p>}
            <p>{MCP_RESULT} Nothing is saved or posted.</p>
          </div>
          <div className={styles.checkCopy}>
            <CopyText inCard joined showLabel kind="message" text={MCP_CHECK} what="the connection check" />
          </div>
        </div>
      </div>
    </section>
  );
}
