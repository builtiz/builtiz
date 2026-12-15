/**
 * The words of each assistant's own page (builtiz.com/assistants/{id}, docs/site-guide.md "AI assistant"), beyond its
 * steps, which are in lib/site-assistants.ts so Settings can show the first one. Written per assistant: its limits as
 * its maker states them, prompts to try, how to disconnect there, and questions. Drawn only while the assistant is
 * shown. A label here is the maker's, read on 8 Dec 2026, and for an assistant tested since, as its test showed it
 * (lib/site-assistants.ts says which were tested, and when).
 */

import { ADDRESS, withAddress } from './assistant-step';
import { assistantHref, shownAssistants, type Assistant } from './site-assistants';
import { connectTitle } from './site-networks';
import { CLOSED_WORDS } from './site-claims';

/**
 * One step as the page draws it once its assistant was walked again in this form (Register 10 Dec, 9): a short title,
 * one line, and one thing to copy or look at. Only the page draws these; Settings keeps the assistant's tested
 * sentences (lib/site-assistants.ts), and a test holds the two to the same labels.
 * - `path`: where to start (`where`, shown), the places to open as flat labels, then the fields to fill (no card when
 *   there are none); a field with `copy` has Copy, and one with `download` links to a file to save (an icon the form
 *   takes). Labels are drawn only for a path: a button inside a sentence is quoted (docs/ui-copy.md, rule 11).
 * - `press`: a button the assistant shows, quoted in its line.
 * - `allow`: Builtiz's own Allow screen, a real capture cropped to the choices (`allow-{id}` in lib/site-captures.json).
 * - `command`: a command to run in a terminal, with Copy, after its line (Claude Code's two, 12 Dec 2026; Codex's one,
 *   which also signs in). It must say what the terminal prints back (`prints`).
 * `see`, on any kind: what shows once the step is done, as the walk saw it, so a person can tell the step worked
 * (Register 10 Dec, 10). Left out where no walk saw it.
 * `prints`, on any kind: the line a terminal prints once the step is done, word for word as the walk saw it, drawn as
 * a quoted line in the terminal's monospace before `see`, never as a picture of a terminal (docs/design-system.md,
 * "Drawn stand-ins"). On `allow` too, as a command waits in the terminal until Allow is pressed.
 * `{address}` in a field's value, a command or a printed line is Builtiz's address, filled in by `connectWith`; in a
 * question's answer, by `faqWith`.
 * In any sentence of a page (a step's line, `see`, a fix, Try it, a limit, Disconnect, a question), a command, a file or
 * a settings line someone would type is written between backticks, and drawn in the terminal's monospace without them
 * (`wordsWithCode`, components/command-words.tsx). A label or a button is quoted instead.
 * A `path` may carry `picture`: the assistant's own form with the fields to fill marked (`form-{id}`).
 * A new kind is added here, in `connectWords`, in `connectWith` and in the page's switch.
 */
export type ConnectStep = { title: string; line: string; see?: string; prints?: string } & (
  | { kind: 'path'; where: string; path: string[]; fields: { label: string; value: string; copy: boolean; download?: string }[]; picture?: AssistantScreen }
  | { kind: 'press' }
  | { kind: 'allow' }
  | { kind: 'command'; command: string; prints: string }
);

/**
 * The assistant's own screen, a real capture from a walk (Register 10 Dec, 10), never drawn: dated, and retaken at each
 * re-check. Not the capture job's (lib/site-captures.json), which draws only Builtiz's screens on the sample account:
 * these are taken by hand in the assistant, so check:captures does not hold them. The page imports each by its file
 * name (app/(site)/site/assistants/[assistant]/pictures.ts) and does not build without it.
 */
export interface AssistantScreen {
  /** Everything the picture says that matters, since on a phone its text is too small to read. */
  alt: string;
  /** The day it was taken, YYYY-MM-DD; the caption shows it. */
  takenOn: string;
}

/** What can go differently from the steps, as the walk saw it, and what to do (Register 10 Dec, 10). */
export interface Fix {
  /** What the person sees or what happens, the assistant's words quoted. */
  happens: string;
  todo: string;
}

/** The last part, after the steps: what to send, and what the assistant shows first (its own box), if anything. */
export interface TryIt {
  line: string;
  prompt: string;
  asks: string | null;
}

/** Builtiz's answer to a new draft, word for word as the API sends it (create_draft, apps/api/src/assistant-tools.ts). */
export const DRAFT_ANSWER = 'Saved the draft. Nothing was scheduled.';

/** Every sentence and label of an assistant's steps in this form, for the tests that read a page's words. */
export function connectWords(connect: AssistantPage['connect']): string[] {
  if (!connect) return [];
  const steps = connect.steps.flatMap((step): string[] => {
    const see = [...(step.prints ? [step.prints] : []), ...(step.see ? [step.see] : [])];
    switch (step.kind) {
      case 'path':
        return [step.title, step.where, ...step.path, ...step.fields.map((field) => `${field.label} ${field.value}`), ...(step.picture ? [step.picture.alt] : []), step.line, ...see];
      case 'press':
      case 'allow':
        return [step.title, step.line, ...see];
      case 'command':
        return [step.title, step.line, step.command, ...see];
      default: {
        // A new kind must say here which of its words the tests read.
        const unknown: never = step;
        throw new Error(`No words for the step ${JSON.stringify(unknown)}`);
      }
    }
  });
  const fixes = (connect.fixes ?? []).flatMap((fix) => [fix.happens, fix.todo]);
  const chat = connect.chat ? [connect.chat.alt] : [];
  return [...chat, ...steps, connect.tryIt.line, connect.tryIt.prompt, ...(connect.tryIt.asks ? [connect.tryIt.asks] : []), ...fixes];
}

/**
 * An assistant's steps with Builtiz's address filled in, as the page shows them: in every field's value, every command
 * and every printed line (`withAddress`, the same swap as Settings' `stepWith`).
 */
export function connectWith(connect: NonNullable<AssistantPage['connect']>, address: string): NonNullable<AssistantPage['connect']> {
  const steps = connect.steps.map((step): ConnectStep => {
    const prints = step.prints === undefined ? {} : { prints: withAddress(step.prints, address) };
    switch (step.kind) {
      case 'path':
        return { ...step, ...prints, fields: step.fields.map((field) => ({ ...field, value: withAddress(field.value, address) })) };
      case 'press':
      case 'allow':
        return { ...step, ...prints };
      case 'command':
        return { ...step, ...prints, command: withAddress(step.command, address) };
      default: {
        // A new kind must say here where Builtiz's address may stand in it.
        const unknown: never = step;
        throw new Error(`No address for the step ${JSON.stringify(unknown)}`);
      }
    }
  });
  return { ...connect, steps };
}

/** An assistant's questions with Builtiz's address filled in, as the page shows them (Codex's settings lines). */
export function faqWith(faq: AssistantPage['faq'], address: string): AssistantPage['faq'] {
  return faq.map((item) => ({ ...item, a: withAddress(item.a, address), ...(item.lines ? { lines: withAddress(item.lines, address) } : {}) }));
}

export interface AssistantPage {
  /** One sentence under the title: what a person can ask for there. */
  lead: string;
  /** What this assistant needs or does not do, as its maker states it (plan, platform). */
  limits: string[];
  /** 3 to 5 things to ask, written for this assistant. */
  prompts: string[];
  /** How to remove Builtiz in the assistant itself; Builtiz's own side is the same for every assistant. */
  disconnect: string;
  /**
   * At least 3 questions, true and written for this assistant, none saying again what `limits` says (Register 13 Dec,
   * 4). `lines`: settings lines the answer names, drawn under it with Copy, one per line (Codex's two in its settings
   * file). `{address}` in an answer or its lines is filled by `faqWith`.
   */
  faq: { q: string; a: string; lines?: string }[];
  /**
   * Its steps in the form you copy and see, once walked in it; without it the page draws the tested sentences. Its
   * `fixes` are drawn after "Things to ask", under "If something looks different"; a fact there is not also in `faq`.
   * `chat` is a real chat in the assistant (`chat-{id}`), drawn in "Try it" as what the person will see (Register
   * 13 Dec, 2).
   */
  connect?: { steps: ConnectStep[]; tryIt: TryIt; fixes?: Fix[]; chat?: AssistantScreen };
}

/**
 * What any connected assistant can do in Builtiz, the same for every assistant: the assistant connection as built
 * (apps/web/PRODUCT.md, docs/architecture.md, the terms): read, draft, and schedule or post if allowed. Builtiz tells
 * every assistant to wait for the person's yes in the chat, but cannot see the chat, so no page promises that yes: it
 * names what Builtiz itself enforces (allowed accounts, 10 a day, Unschedule, the emailed Undo).
 */
export const ASSISTANT_CAN = [
  'It reads your drafts, your posts and your social accounts in Builtiz.',
  'It writes drafts, which wait in Approvals until you approve them. It can change drafts, yours too.',
  'It schedules, posts or unschedules only if you allowed it, and only on the accounts you chose. Builtiz tells it to wait for your yes in the chat, but cannot see your chat.',
  'All your assistants together post at most 10 times a day. You can undo anything an assistant schedules before it posts.',
] as const;

/** Builtiz's own side of disconnecting, the same for every assistant (Settings, AI assistants). */
export const DISCONNECT_IN_BUILTIZ = 'In Builtiz, open Settings, then AI assistants. Press "…" beside the assistant, then Disconnect. That assistant can no longer read or write anything in Builtiz.';

/**
 * The account line's words, in the phase they are true in. Before launch they are the pricing page's own, so the two
 * pages never say it differently.
 */
export const ACCOUNT_WORDS = {
  need: 'You need a Builtiz account.',
  closed: CLOSED_WORDS,
  open: 'You can connect an AI assistant on every Builtiz plan, Free too.',
} as const;

/**
 * Builtiz's own need, first under "What {name} needs" on every assistant page (Fable's review of #138): the steps sign
 * in to Builtiz, so a person needs an account there. Before launch that alone: "not open yet" is said once, above the
 * steps (`closedLine`, Register 13 Dec, 5). Once open, that every plan has the assistant connection
 * (apps/web/PRODUCT.md, the free plan's row).
 */
export function accountLine({ prelaunch }: { prelaunch: boolean }): string {
  return prelaunch ? ACCOUNT_WORDS.need : `${ACCOUNT_WORDS.need} ${ACCOUNT_WORDS.open}`;
}

/**
 * Where "Approvals" in "Try it" links: the app's Approvals, only once anyone can make an account. Before launch a
 * visitor with none would land on a sign-in they cannot pass, so it stays a plain word.
 */
export function approvalsHref({ prelaunch, appUrl }: { prelaunch: boolean; appUrl: string | null | undefined }): string | null {
  return !prelaunch && appUrl ? `${appUrl}/approvals` : null;
}

/** What a page offers to copy under its lead: the command to run, Builtiz's address, or nothing. */
export type LeadCopy = { kind: 'command' | 'address'; text: string } | null;

/**
 * What a page offers to copy under its lead. Builtiz's address, for someone who has added an MCP server before
 * (Register 10 Dec, 10 (1)); but where the first step is a command to run in a terminal, that command (Register 12 Dec,
 * 7): a person there runs a command, and the address alone is nothing they can paste; the address then follows "Try
 * it". Read from the steps with the address filled in (`connectWith`), so it is the same command as step 1's. A page
 * still in its tested sentences offers nothing here.
 */
export function leadCopy(connect: AssistantPage['connect'], address: string): LeadCopy {
  if (!connect) return null;
  const first = connect.steps[0];
  return first?.kind === 'command' ? { kind: 'command', text: first.command } : { kind: 'address', text: address };
}

/** How many steps an assistant's page draws: its steps you copy and see once walked in them, else its tested sentences. */
export function connectCount(assistant: Pick<Assistant, 'id' | 'steps'>): number {
  return ASSISTANT_PAGES[assistant.id]?.connect?.steps.length ?? 1 + assistant.steps.length;
}

/**
 * "Connect Claude in 3 steps": an assistant's row on the home page and on /assistants (Register 13 Dec, 3), counted as
 * its page counts its steps, in the words a network's row uses.
 */
export function assistantConnectTitle(assistant: Pick<Assistant, 'id' | 'name' | 'steps'>): string {
  return connectTitle(assistant.name, connectCount(assistant));
}

/**
 * The home page's rows of assistants (Register 13 Dec, 3): one per assistant whose own page is drawn, so each row links
 * to a page that exists: shown today (tested within 90 days), on a copy with a whole address to paste, as the page's
 * `generateStaticParams` asks. Empty otherwise, and the home page then draws no section.
 */
export function assistantRows(address: string, day: Date = new Date()): { id: string; name: string; href: string; title: string }[] {
  if (!address.startsWith('http')) return [];
  return shownAssistants(day).map((one) => ({ id: one.id, name: one.name, href: assistantHref(one), title: assistantConnectTitle(one) }));
}

export const ASSISTANT_PAGES: Record<string, AssistantPage> = {
  claude: {
    // "Save a draft in Builtiz", not "draft a post": on claude.ai, "Draft a post" got the words in the chat (12 Dec).
    lead: 'Ask Claude, in the chat, to save a draft in Builtiz about what you shipped. You approve it there.',
    // Walked on 12 Dec 2026 (UTC) on claude.ai on the web, on the Ultra plan (Register 12 Dec, 9): every label as
    // claude.ai and Builtiz showed it that day. The founder filled claude.ai's form and pressed "Reconnect". On 13 Dec
    // 2026 (UTC) he opened the form again with "OAuth" and cancelled it: "…" at the right of "Other options" opens a box
    // with a "Sign in when needed" tick box, so step 1 names that click.
    connect: {
      steps: [
        {
          kind: 'path',
          title: 'Add Builtiz in Claude',
          where: "In Claude's left sidebar, open",
          path: ['Plugins', 'Add', 'Add custom connector'],
          // The fields as the form shows them after "Continue". Left as it is: "Name" (Builtiz, the name Builtiz gives)
          // and the "OAuth client" row that "OAuth" brings, already on Claude's own.
          fields: [
            { label: 'Server URL', value: ADDRESS, copy: true },
            { label: 'Sign-in method', value: 'OAuth', copy: false },
            { label: 'Other options', value: 'Sign in when needed', copy: false },
          ],
          // No picture of the form (Register 12 Dec, 6 (2)): one line says the click, "…" then the tick box.
          // "OAuth" brings claude.ai's amber warning and "Add anyway"; with "Sign in when needed" on, both went.
          line: 'Paste the address and press "Continue". Under "Sign-in method", choose "OAuth". Claude then warns that Builtiz didn\'t ask for sign-in. In "Other options", press "…" and tick "Sign in when needed". The warning goes, and the button says "Add". Leave the rest as it is, and press "Add".',
          // "Authorization" there said "Sign-in required" before and after both Allows, so the line does not quote it.
          see: 'Builtiz\'s page in Claude, with "Added".',
        },
        {
          kind: 'press',
          title: 'Sign in from a chat',
          // Nothing signs in at Add: the first question that needs an account fails, and claude.ai shows this card
          // above the message box, under Claude's answer.
          line: 'Open a new chat and ask Claude to list your social accounts in Builtiz. Claude can\'t list them yet, and shows a card above the message box, "Authorization required". Press "Reconnect" on it.',
          // Seen at the second "Reconnect"; a person who is signed out signs in first (the sign-in keeps the request, #124).
          see: 'Builtiz\'s screen, "Allow Claude to use Builtiz?". If you\'re signed out, sign in to Builtiz first.',
        },
        {
          kind: 'allow',
          title: 'Allow in Builtiz',
          // A first connect starts on the choice that schedules (lib/assistants.ts, startingChoice).
          line: 'Choose what Claude may do, and press Allow. To let it schedule, keep "Schedule after you confirm in the chat" chosen.',
          // The card went, and Claude did not ask again by itself; asked again, it listed the 8 accounts.
          see: 'Back in Claude, the card is gone. Ask Claude again, and it lists your social accounts.',
        },
      ],
      // On Builtiz's own account, 12 Dec 2026: two drafts saved, nothing scheduled, then deleted. Cropped to the chat:
      // no sidebar, header or message box, and not Claude's last paragraph, which named another Bluesky account.
      chat: {
        alt: 'A chat in Claude. The message: "Save 2 drafts in Builtiz, one for Builtiz\'s Bluesky and one for its X. Each says that Builtiz now posts to Telegram channels and Discord channels too." Claude answers under "Used Builtiz". It says it saved both drafts in Builtiz, that nothing is scheduled and that neither has a time yet. It links each draft, one for Bluesky and one for X. Last, it quotes the words both drafts share, which end with "Write once, schedule everywhere you build in public."',
        takenOn: '2026-12-12',
      },
      tryIt: {
        line: 'To check that it works, open a new chat in Claude. Then send this.',
        // Claude saved this draft on 12 Dec 2026, 20 minutes after Allow, with no new sign-in.
        prompt: 'Save a draft in Builtiz that says: "Shipped dark mode today."',
        // Seen with "Permission mode" on "Manual", where the founder pressed "Allow once"; on "Auto", every other chat
        // that day, no box showed. What "Always allow" changes was not tested, so the line does not name it.
        asks: 'If Claude\'s "Permission mode" is "Manual", Claude first shows a box, "Claude wants to use Write a draft from Builtiz". Press "Allow once".',
      },
      // In the order of the steps, then the rest. Each is from the walk of 12 Dec 2026 unless it says otherwise.
      fixes: [
        { happens: 'In "Add custom connector", the button says "Add anyway".', todo: 'Claude shows this while "Sign in when needed" is off, with a warning that Builtiz didn\'t ask for sign-in. In "Other options", press "…" and tick "Sign in when needed". The button then says "Add".' },
        // Under "No sign-in", the form's own choice ("Detected"), "Other options" held only "+ Add extra header"; with
        // "OAuth", "…" showed at the row's right (12 and 13 Dec).
        { happens: 'In "Other options", there is no "…".', todo: 'Choose "OAuth" under "Sign-in method" first. In our test, "…" showed with "OAuth", not with "No sign-in".' },
        // Not walked: Builtiz added with "No sign-in", the form's own choice. claude.ai's warning says tools that need an
        // account need "Sign in when needed", so the fix is the add of step 1, and it claims no result.
        { happens: 'Claude can\'t list your social accounts, and shows no card.', todo: 'Remove Builtiz in Plugins, and add it again as step 1 says, with "OAuth" and "Sign in when needed".' },
        // Claude's own sentence, written by the model, in one run: key the fix on what it says, not its exact words.
        { happens: 'The first time you ask, Claude says its sign-in to Builtiz has expired.', todo: 'In our test, Claude said this before anyone had signed in, so nothing had expired. Press "Reconnect" on the card "Authorization required", press Allow in Builtiz, then ask again.' },
        // 9 Dec 2026: after the first "Reconnect", a page said "Couldn't connect"; the second worked. Not seen since.
        { happens: 'After "Reconnect", a page says "Couldn\'t connect".', todo: 'Return to the chat and press "Reconnect" again. In an earlier test, the second press opened Builtiz.' },
        // The recipe's "Draft a post for …" got two drafts as chat text, and Claude asked whether to save them.
        { happens: 'Claude writes the post in the chat, not in Builtiz.', todo: 'Ask Claude to save it in Builtiz, for example by starting with "Save a draft in Builtiz". In our test, a message that said "Draft a post" made Claude write the words in the chat. Claude then asked whether to save them.' },
        // "Drafts only" at Allow: schedule_post was refused with Builtiz's words, and Claude saved the time on the draft.
        // Then scheduling allowed in Settings, and asked again: claude.ai's card.
        { happens: 'Claude drafts but does not schedule.', todo: 'In our test, this happened when we chose "Drafts only" for Claude. In Builtiz, open Settings, then AI assistants, and change what Claude may do. Then ask Claude to schedule again. In our test, Claude then showed "Allow additional access to continue". Press "Reconnect" on that card, then Allow in Builtiz.' },
        // "Reconnect" opened Allow on what Settings held. Claude's own words pointed to its connector settings.
        { happens: 'Claude shows a card, "Allow additional access to continue".', todo: 'Press "Reconnect" on the card, press Allow in Builtiz, and ask Claude again. In our test, Claude then scheduled. It also said to reconnect in its connector settings, but the card was enough.' },
      ],
    },
    limits: [
      // Tested on the Ultra plan, 12 Dec 2026: the page names only that plan (Register 9 Dec, 15).
      'We tested Builtiz in Claude on the web, on the Ultra plan. There, Claude drafted and scheduled posts. We did not test other plans.',
      // Claude's help page, read 12 Dec 2026. Cowork and the phone apps are cut: not walked, and the page no longer says it.
      'Claude\'s help page says every plan can add a custom connector, and that the free plan can add only one.',
      // Said once, here, not also in Questions (Register 13 Dec, 4). The second sentence is Builtiz's own fact, not the
      // help page's: an Allow belongs to one Builtiz account.
      'Claude\'s help page says that on a Team or Enterprise plan, an owner adds Builtiz once in Organization settings. Each person then signs in with their own Builtiz account.',
    ],
    prompts: [
      'Save a draft in Builtiz about the release notes I pasted, for Bluesky and LinkedIn.',
      'Look at my drafts in Builtiz and tell me which one is too long for X.',
      'Write 3 short posts about this week\'s fix, and save them as drafts in Builtiz.',
    ],
    // "…", "Refresh tools list", "Disconnect" and "Remove" as claude.ai's Plugins page showed them on 12 Dec 2026.
    disconnect: 'In Claude, open Plugins, press "…" beside Builtiz, then "Remove".',
    faq: [
      // Before setting up, then using it. What can go differently while setting up is in `connect.fixes`; the plans and
      // the team are in "What Claude needs" only (Register 13 Dec, 4).
      { q: 'Does Claude see my other drafts?', a: 'It can read your drafts and posts in Builtiz while it is connected, to work with them. It never reads your feed or your messages on a network.' },
      { q: 'Where do the drafts it writes go?', a: 'To Approvals in Builtiz, marked "From Claude", where you approve them.' },
      // 12 Dec 2026, "Permission mode" on "Manual": the box's amber note.
      { q: 'Why does Claude say "Anthropic hasn\'t reviewed this connector"?', a: 'Anthropic makes Claude. In our test, Claude showed this note in its own box, with "Permission mode" on "Manual". You add Builtiz yourself, by its address, as a custom connector. Builtiz tells Claude to show you the words and wait for your yes. You can unschedule any post in Builtiz before it posts.' },
    ],
  },
  'claude-code': {
    lead: 'Ask Claude Code, as you finish a change, to draft a post about it. You approve it in Builtiz.',
    // Walked on 11 and 12 Dec 2026 on the founder's Mac, Claude Code 2.1.345 and 2.1.346 (Register 12 Dec, 1 to 4):
    // shell commands only, added for every project, steps in words. Each printed line is word for word from the walk
    // (Claude Code's check mark left out); `{address}` stands for the address it printed.
    connect: {
      steps: [
        {
          kind: 'command',
          title: 'Add Builtiz for all your projects',
          line: 'In your terminal, outside Claude Code, run this command.',
          command: `claude mcp add --transport http --scope user builtiz ${ADDRESS}`,
          // 12 Dec 2026, Claude Code 2.1.346. From then on Claude Code used this Builtiz in every folder, and hid the
          // one from Claude on the web (claude mcp list showed only "builtiz" in an empty folder).
          prints: `Added HTTP MCP server builtiz with URL: ${ADDRESS} to user config`,
        },
        {
          kind: 'command',
          title: 'Sign in',
          line: 'Then run this command. It opens Builtiz in your browser.',
          command: 'claude mcp login builtiz',
          // Seen in both walks (11 and 12 Dec 2026). It also printed the link to open (fixes).
          prints: 'Starting authentication for "builtiz"…',
          see: 'Your browser then shows Builtiz\'s screen, "Allow Claude Code to use Builtiz?". If you\'re signed out of Builtiz, sign in first.',
        },
        {
          kind: 'allow',
          title: 'Allow in Builtiz',
          // A first connect starts on the choice that schedules (lib/assistants.ts, startingChoice).
          line: 'Choose what Claude Code may do, and press Allow. To let it schedule, keep "Schedule after you confirm in the chat" chosen. Then return to your terminal.',
          // The command of step 2 waits for Allow, then prints this (11 and 12 Dec 2026).
          prints: 'Authenticated with "builtiz". Its tools are now available in Claude Code.',
          see: 'Claude Code prints this in your terminal, under the command of step 2.',
        },
      ],
      // 12 Dec 2026, Claude Code 2.1.346 in Terminal, 64 columns wide so its words stay readable at 34rem (a 104-column
      // take drew them at 8 px), on Builtiz's own account: one draft saved with no account and no time, nothing
      // scheduled, then left for the founder to delete. Cropped to the chat: no name, folder or plan, and no time it
      // finished. Run with only Builtiz's servers loaded (--strict-mcp-config) and its draft tools allowed,
      // so no box of Claude Code's own shows; the words are the chat a person gets.
      chat: {
        alt: "A chat in Claude Code, in a terminal. The person asks for a draft in Builtiz, with no social accounts and no time. The draft says that Builtiz now posts to Telegram channels and Discord channels too. Claude Code uses Builtiz twice. It answers that it saved the draft with no social accounts and no time yet. Below are the draft's words, its link and the link to Approvals. Nothing is scheduled or posted until you approve it.",
        takenOn: '2026-12-12',
      },
      tryIt: {
        line: 'To check that it works, run `claude` in any project\'s folder to start Claude Code. Then send this.',
        prompt: 'Save a draft in Builtiz that says: "Fixed the sign-in bug today."',
        // 2.1.346 in manual mode, as a new person has it, before "builtiz — Write a draft". Not seen in auto mode, so "may".
        asks: 'Claude Code may ask "Do you want to proceed?" before it uses a Builtiz tool. Choose "Yes". "Yes, and don\'t ask again" stops it asking for that tool in that project.',
      },
      // In the order of the steps, then the rest. Each is from the walks of 11 and 12 Dec 2026 unless it says otherwise.
      fixes: [
        // 11 Dec 2026: Builtiz's free tools answer without an account, so Claude Code's health check passes.
        { happens: '`claude mcp list` says builtiz is "Connected" before you sign in.', todo: 'Builtiz answers some questions without an account, so Claude Code sees it as connected. Run the command in step 2 to sign in.' },
        // Printed by every run of claude mcp login; in both walks the browser opened by itself.
        { happens: 'The browser does not open after step 2.', todo: 'Open the link Claude Code printed after "If the browser didn\'t open, visit:". It prints the link every time.' },
        // The /mcp way was the page's step on 9 Dec 2026 (Claude Code 2.1.339 and 2.1.340); not walked again since.
        { happens: 'You are already inside Claude Code.', todo: 'Type `/mcp`, choose builtiz, then "Authenticate". Builtiz opens in your browser, as in step 2. We tested this on an earlier Claude Code, 2.1.340.' },
        // 12 Dec 2026: "Drafts only" at Allow, then scheduling allowed in Settings; Builtiz asked for more access, and a
        // second sign-in with scheduling chosen let the same draft schedule.
        { happens: 'Claude Code says Builtiz "needs additional permissions".', todo: 'This happens if you chose "Drafts only" in step 3 and later allowed scheduling in Settings. Claude Code names `/mcp`, but this works too: run `claude mcp login builtiz` again. Keep "Schedule after you confirm in the chat" chosen, and press Allow. In our test, Claude Code could then schedule.' },
        // 12 Dec 2026: added for every project beside the one-folder add, it used the earlier sign-in. The walk signed out
        // before it removed the one-folder add, then signed in again; removing it without signing out was not walked.
        { happens: 'You added Builtiz for one project only, with this page\'s earlier steps.', todo: 'Run the command in step 1. Then, in that project\'s folder, run `claude mcp remove builtiz -s local`. You may need to sign in again, as in step 2. We did not test these steps in this order.' },
      ],
    },
    limits: [
      'Claude Code runs in your terminal. You run 2 commands, and press Allow once in your browser.',
      'We tested Builtiz on Claude Code 2.1.346, on a Mac.',
    ],
    prompts: [
      'Draft a post about the commits on this branch, for Bluesky and Mastodon.',
      'Read the changelog for this release and save a draft announcing it.',
      'Schedule the draft about the PDF export for tomorrow morning.',
      'Write a short post about the bug I fixed today, and keep it under 300 characters.',
    ],
    // Both commands ran in the 9 Dec 2026 test, and again on 11 and 12 Dec. On 12 Dec remove ran with "-s local" only;
    // without it, Claude Code's help (2.1.346) says it removes Builtiz from whichever place has it.
    disconnect: 'In your terminal, run `claude mcp logout builtiz` to sign Claude Code out of Builtiz. To remove it too, run `claude mcp remove builtiz`.',
    faq: [
      // Before setting up, then using it. What can go differently while setting up is in `connect.fixes`. No "Can it
      // schedule without me?": "What Claude Code can do" and "Try it" answer it (docs/site-guide.md, section 7).
      // 12 Dec 2026: from an empty folder, a draft showed "From Claude Code" in Approvals.
      { q: 'Does it work in every project?', a: 'Yes. Step 1 adds Builtiz for all your projects. In our test, a draft saved from another project showed "From Claude Code" in Approvals.' },
      // 12 Dec 2026: once added, claude mcp list showed only "builtiz" in any folder, no longer "claude.ai Builtiz".
      { q: 'I connected Builtiz in Claude on the web too. Which one does Claude Code use?', a: 'The Builtiz you add in step 1. In our test, Claude Code then stopped using the one from Claude on the web.' },
      { q: 'Does Claude Code read my code to write the post?', a: 'Claude Code reads what it already reads in your project. Builtiz gets only the draft it writes, never your code.' },
    ],
  },
  codex: {
    lead: 'Ask Codex to draft a post about the change you made together. You approve it in Builtiz.',
    // Walked on 11 Dec 2026 (UTC) on the founder's Mac, codex-cli 0.175.0 (Register 12 Dec, 1 to 4): one command adds
    // Builtiz and signs in, steps in words. Each printed line is word for word from the walk; `{address}` stands for the
    // address it printed. No chat picture: the walk took none, and a chat picture comes only from a walk (Register 12
    // Dec, 6), so the page waits for the next one.
    connect: {
      steps: [
        {
          kind: 'command',
          title: 'Add Builtiz and sign in',
          line: 'In your terminal, run this command. You need Codex 0.147 or later: to check, run `codex --version` first. The command adds Builtiz to Codex, opens Builtiz in your browser and waits for you to press Allow.',
          command: `codex mcp add builtiz --url ${ADDRESS}`,
          // 11 Dec 2026, a first add: this line, then "Detected OAuth support. Starting OAuth flow…" (left out: "OAuth" is
          // not a word the site says), then the link to open (fixes), then a wait for Allow.
          prints: "Added global MCP server 'builtiz'.",
          see: 'Your browser then opens Builtiz\'s screen, "Allow Codex to use Builtiz?". If you\'re signed out of Builtiz, you sign in first.',
        },
        {
          kind: 'allow',
          title: 'Allow in Builtiz',
          // A first connect starts on the choice that schedules (lib/assistants.ts, startingChoice).
          line: 'Choose what Codex may do, and press Allow. To let it schedule, keep "Schedule after you confirm in the chat" chosen. Then go back to your terminal.',
          // The command of step 1 waits for Allow, then prints this (11 Dec 2026). `codex mcp login builtiz` prints a
          // longer line, "Successfully logged in to MCP server 'builtiz'.".
          prints: 'Successfully logged in.',
          see: 'Codex prints this under the command of step 1.',
        },
      ],
      tryIt: {
        line: 'To check that it works, run `codex` in a project\'s folder to start Codex. Then send this.',
        // Codex saved this draft on 11 Dec 2026 (the walk's re-test).
        prompt: 'Save a draft in Builtiz that says: "Shipped dark mode today."',
        // Codex asks first only before a tool that can change what is posted: on 12 Dec it saved a draft with
        // approvals "on-request" and asked nothing.
        asks: null,
      },
      // In the order of the steps, then the rest. Each is from the walk of 11 Dec 2026 unless it says otherwise.
      fixes: [
        // 9 Dec 2026, Codex 0.144.1, after Allow (openai/codex#31573, fixed in 0.147.0).
        { happens: 'Codex says "Authorization server response missing required issuer".', todo: 'Your Codex is older than 0.147 and cannot finish the sign-in. Update Codex, then run `codex mcp login builtiz`. If Builtiz\'s Allow screen opens, press Allow.' },
        // Printed by every sign-in of the walk, step 1's and both `codex mcp login builtiz`; the browser opened by itself.
        // The walk saw `codex mcp add` sign in on 0.175 only; an earlier Codex that adds without signing in prints no link.
        { happens: 'The browser does not open after step 1.', todo: 'Open the link Codex printed under "by opening this URL in your browser:". If it printed no link, run `codex mcp login builtiz`.' },
        // "Drafts only" at Allow: Codex saved the proposed time with update_draft and did not call schedule_post. Its
        // words differed by run ("awaiting approval", "Awaiting approval.").
        { happens: 'Codex says the post is awaiting approval and saves the time on the draft.', todo: 'You chose "Drafts only" in step 2, so Codex may only draft. Approve the draft in Approvals in Builtiz. To let Codex schedule, change what it may do in Settings. Then run `codex mcp login builtiz`, keep "Schedule after you confirm in the chat" chosen, and press Allow.' },
        // "Drafts only" at Allow, then scheduling allowed in Settings: Codex 0.175.0 does not ask for more access and
        // shows its own transport error. A new sign-in with scheduling chosen let the same draft schedule.
        { happens: 'Codex says "Insufficient scope" when it schedules.', todo: 'This happens if you chose "Drafts only" in step 2 and later allowed scheduling in Settings. Run `codex mcp login builtiz`, keep "Schedule after you confirm in the chat" chosen, and press Allow. In our test, Codex could then schedule.' },
        // approval_policy = "never" (the founder's own setting): Codex stopped schedule_post before it reached Builtiz.
        // The fix line is Register 12 Dec, 4; `-a on-request` is in codex --help (0.175.0) but was not walked.
        { happens: 'Codex says "MCP tool call requires approval, but approval policy is never".', todo: 'Your Codex is set to never ask you, so it refuses to schedule. Start Codex with `codex -a on-request`, so it can ask you. We did not test this.' },
      ],
    },
    limits: [
      // Tested 9 Dec 2026: 0.144.1 failed after Allow, 0.175.0 signed in. Codex's own issue (openai/codex#31573) puts the
      // fix in 0.147.0 (Register 9 Dec, 21).
      'Codex 0.147 or later signs in to Builtiz. Older versions, such as 0.144, stop after you press Allow. To see your version, run `codex --version`.',
      // The walk sent every message with `codex exec`, one command per message, not inside Codex's own screen.
      'We tested Builtiz on Codex 0.175 on a Mac, sending each message with `codex exec` in the terminal.',
    ],
    prompts: [
      'Draft a post about the pull request we finished, for LinkedIn.',
      'Turn these release notes into a short post for X and save it as a draft.',
      'Show me my scheduled posts for this week in Builtiz.',
    ],
    // Walked in this order on 11 Dec 2026: `codex mcp logout builtiz` printed "Removed OAuth credentials for 'builtiz'.",
    // then `codex mcp remove builtiz` printed "Removed global MCP server 'builtiz'.". Remove alone was not walked.
    disconnect: 'In your terminal, run `codex mcp logout builtiz` to sign Codex out of Builtiz. To remove Builtiz from Codex too, run `codex mcp remove builtiz`.',
    faq: [
      // Before setting up, then using it. What can go differently while setting up is in `connect.fixes`.
      // 12 Dec 2026, Register 12 Dec, 3: Codex signed in with the ChatGPT account that added Builtiz listed the accounts
      // and saved a draft through ChatGPT's Builtiz, with no command; all 8 accounts came back as ChatGPT's row allows,
      // and Approvals said "From ChatGPT". Scheduling through it from Codex was not tried, and nor was Codex signed in
      // with a key in place of a ChatGPT account, so the answer names only the account and the draft. With both added, Codex
      // listed both sets of tools (11 Dec, run 1); which one it uses was not tested.
      { q: 'I added Builtiz in ChatGPT. Does Codex have it already?', a: 'Yes, if you sign in to Codex with that ChatGPT account. In our test, Codex saved a draft through it with no setup, and Approvals showed it "From ChatGPT". It follows what you chose for ChatGPT in Settings in Builtiz. If you also add Builtiz with the steps above, Codex has it twice, each with its own choices. We did not test which one Codex uses.' },
      // 11 Dec 2026: `codex mcp add` wrote exactly these two lines; the walk's first run wrote them by hand, then signed
      // in with `codex mcp login builtiz` (Register 12 Dec, 1: the lines go here, not in the steps).
      { q: 'Where does Codex keep Builtiz?', a: 'In `~/.codex/config.toml`, its settings file. Step 1 writes these two lines there. If you keep that file by hand, add them yourself, then run `codex mcp login builtiz` to sign in.', lines: `[mcp_servers.builtiz]\nurl = "${ADDRESS}"` },
      { q: 'Can I use it in the Codex app and the editor too?', a: 'Yes. They read the same settings file as Codex in your terminal, so Builtiz is there once step 1 has run. We tested the terminal only.' },
      // 11 Dec 2026: still signed in at 20 minutes, past Builtiz's 15-minute key, with no new Allow. Watched no longer.
      // No "Does Codex post on its own?": "What Codex can do" answers it (docs/site-guide.md, section 7).
      { q: 'Will I have to sign in again?', a: 'Not in our test. Codex renews its sign-in by itself, and it still worked 20 minutes later with no new Allow.' },
    ],
  },
  'grok-build': {
    lead: 'Ask Grok Build, once called Cursor, to draft a post about what you built. You approve it in Builtiz.',
    limits: [
      'Grok Build reads the file in your home folder for every project. A file in one project counts for that project only. The file keeps its Cursor name.',
      'Its cloud agents do not read the file in your home folder.',
    ],
    prompts: [
      'Draft a launch post for the feature in this folder, for Bluesky and X.',
      'Save a draft that sums up today\'s commits in three sentences.',
      'Which of my drafts in Builtiz are not scheduled yet?',
    ],
    disconnect: 'Remove the builtiz lines from ~/.cursor/mcp.json.',
    faq: [
      { q: 'Should I add it for one project or all of them?', a: 'Add it in your home folder to have it everywhere, or in one project to keep it there.' },
      // Grok Build's page, read 8 Dec 2026 (docs.grok.com/build/agents-window/mcp): "Hosted Cloud Agents don't read
      // ~/.cursor/mcp.json. They use the servers configured at cursor.com/agents and your team's servers."
      { q: 'Does it work in cloud agents?', a: 'Not from the file in your home folder. Cloud agents use the servers set up for them in your Grok Build account.' },
      { q: 'I use Cursor. Is this the same?', a: 'Yes. Cursor is now called Grok Build, from the same maker. It still reads ~/.cursor/mcp.json.' },
      { q: 'Will Grok Build post without asking?', a: 'Builtiz tells it to ask you first in its chat. Builtiz cannot see that chat, so you can also unschedule any post in Builtiz.' },
      { q: 'How does it sign in?', a: 'Grok Build opens Builtiz in your browser the first time, where you choose what it may do.' },
    ],
  },
  'vs-code': {
    lead: 'Ask Copilot in VS Code to draft a post about your latest change. You approve it in Builtiz.',
    limits: [
      'Builtiz works with Copilot in VS Code. An organization can turn servers like it off for its members.',
      'You can add it for you alone, or for one workspace.',
    ],
    prompts: [
      'Draft a post about the issue we closed today, for Mastodon.',
      'Save a draft announcing version 2.4 with the three biggest changes.',
      'Schedule my draft about dark mode for Friday morning.',
    ],
    disconnect: 'In VS Code, find builtiz in your servers, open its "…" menu and press "Uninstall".',
    faq: [
      { q: 'Do I need Copilot?', a: 'Yes. Builtiz works with Copilot in VS Code.' },
      { q: 'My organization blocks it. What now?', a: 'Ask whoever runs Copilot for your organization to allow it. Builtiz cannot change that setting.' },
      { q: 'Does it post on its own?', a: 'It saves drafts for you to approve. Before it schedules, Builtiz tells it to wait for your yes in the chat.' },
      { q: 'Why does VS Code ask me to sign in?', a: 'Builtiz needs to know who you are, then you choose what VS Code may do. It happens once.' },
    ],
  },
  antigravity: {
    lead: 'Ask the agent in Antigravity to draft a post about the task it finished. You approve it in Builtiz.',
    // Re-read 14 Dec 2026 (antigravity.google/docs/mcp, Register 14 Dec, assistants 3). WAITS FOR THE WALK: every label
    // quoted here was read through a summary of the page; the walk of the Antigravity app corrects them.
    limits: [
      'The Antigravity app, its editor and agy read one settings file. Each of them signs in to Builtiz on its own.',
      'Antigravity signs in through a code you copy from your browser and paste back into the app.',
      'You can add it for you alone, or in one workspace.',
    ],
    prompts: [
      'Write a post about the feature we built today, for LinkedIn and Bluesky.',
      'Save a draft listing what changed in this release.',
      'Tell me which of my posts are scheduled for tomorrow.',
    ],
    disconnect: 'In the Antigravity app, open "Customizations", then "Installed". Under "MCP Servers", open the "⋮" menu beside builtiz and press "Delete".',
    faq: [
      { q: 'Where is the settings file?', a: 'For you alone, it is ~/.gemini/config/mcp_config.json. For one workspace, it is .agents/mcp_config.json inside that workspace.' },
      { q: 'I signed in through the app. Why does agy ask again?', a: 'Each of the app, the editor and agy keeps its own sign-in. In agy, type `/mcp` and choose "Authenticate".' },
      { q: 'Does the agent post without asking?', a: 'Builtiz tells it to show you the words and wait for your yes. It can post only to the accounts you allowed.' },
      { q: 'What can it read in Builtiz?', a: 'Your drafts, your posts and your social accounts in Builtiz. Nothing from your networks themselves.' },
    ],
  },
  chatgpt: {
    lead: 'Ask ChatGPT, in a chat on the web, to draft a post about what you shipped. You approve it in Builtiz.',
    // Walked by the founder on 10 Dec 2026 (web, Plus): every label as ChatGPT and Builtiz showed it that day.
    connect: {
      steps: [
        {
          kind: 'path',
          title: 'Add Builtiz on the web',
          where: "In ChatGPT's left sidebar, open",
          path: ['Plugins', 'Add', 'Add custom MCP server'],
          fields: [
            // ChatGPT takes an app's icon only when it is added; without one, a chat shows a broken picture beside
            // Builtiz (10 Dec 2026). PNG only, at most 10 KB: public/brand/builtiz-icon.png is 256 px and 4 KB.
            { label: 'Icon', value: 'Download builtiz-icon.png', copy: false, download: '/brand/builtiz-icon.png' },
            { label: 'Name', value: 'Builtiz', copy: false },
            { label: 'Server URL', value: ADDRESS, copy: true },
            { label: 'Authentication', value: 'OAuth (already chosen)', copy: false },
          ],
          // Taken in ChatGPT on 10 Dec 2026, when Builtiz was added again with its icon; marked in Builtiz's orange.
          picture: {
            alt: 'ChatGPT\'s form "Add custom MCP server", with 4 fields marked in orange. The icon is builtiz-icon.png, Name is Builtiz, Server URL is Builtiz\'s address, and Authentication is "OAuth".',
            takenOn: '2026-12-10',
          },
          line: 'Under "Icon", choose the file you downloaded. ChatGPT takes an icon only here, and chats show a broken picture without one. Leave the rest as it is. Tick "I understand and want to continue", then press "Create as a plugin".',
          // A first add, 9 Dec and 10 Dec 2026, the icon seen on the card on 10 Dec; a reinstall skips the card (fixes).
          see: 'A card with Builtiz\'s icon and "Continue to Builtiz".',
        },
        {
          kind: 'press',
          title: 'Continue to Builtiz',
          line: 'Press "Continue to Builtiz" on the card.',
          // 9 Dec 2026; a person who is signed out signs in first (the sign-in keeps the request, #124).
          see: 'Builtiz\'s screen, "Allow ChatGPT to use Builtiz?". If you\'re signed out, sign in to Builtiz first.',
        },
        {
          kind: 'allow',
          title: 'Allow in Builtiz',
          // A first connect starts on the choice that schedules (lib/assistants.ts, startingChoice).
          line: 'Choose what ChatGPT may do, and press Allow. To let it schedule, keep "Schedule after you confirm in the chat" chosen.',
          // 9 Dec 2026, a first add. ChatGPT's toast is not quoted: it said "Primary is now connected" on 9 Dec and
          // "Builtiz plugin installed" on a reinstall on 10 Dec.
          see: 'Back in ChatGPT, Builtiz is listed in Plugins.',
        },
      ],
      // On Builtiz's own account, 10 Dec 2026, after Builtiz was added again with its icon: two drafts saved, nothing
      // scheduled, then deleted. ChatGPT's header and message box were hidden, two pieces joined at an empty row, and
      // its last line cut under the button (it said "platform-specific", a word the site keeps off).
      chat: {
        alt: 'A chat in ChatGPT. The message, after Builtiz\'s icon and name: "Builtiz now posts to Telegram channels and Discord channels too. Draft a post for Builtiz\'s Bluesky and one for its X." ChatGPT saves both as drafts in Builtiz. Below are the two drafts, each under its account\'s name. Last, a button says "Review & approve in Builtiz".',
        takenOn: '2026-12-10',
      },
      tryIt: {
        line: 'To check that it works, open a new chat, type @Builtiz and pick it from the list. Then send this.',
        prompt: 'Save a draft in Builtiz that says: "Shipped dark mode today."',
        // Seen before the draft in one of the two 10 Dec walks, so "may".
        asks: 'ChatGPT may first show its own box, "Allow ChatGPT to use Builtiz?". It has the same title as Builtiz\'s screen. If it shows, press "Allow once".',
      },
      // In the order of the steps, then the rest. Each is from a walk on 9 or 10 Dec 2026.
      fixes: [
        { happens: 'ChatGPT says "An app with this name already exists".', todo: 'You added Builtiz before, and ChatGPT keeps its name. You don\'t need another name. In Plugins, open Builtiz and press "Install plugin". Builtiz then opens without the "Continue to Builtiz" card. Continue from step 3.' },
        // 10 Dec 2026: a second add under another name reused ChatGPT's sign-in; Builtiz's Allow never opened.
        { happens: 'Builtiz does not open after "Continue to Builtiz".', todo: 'In our test, this happened when ChatGPT already had Builtiz under another name. ChatGPT reused that sign-in, so Builtiz\'s screen did not show. To keep one Builtiz, uninstall the other in Plugins.' },
        // 10 Dec 2026: Builtiz added without an icon showed a broken picture; deleted and added again with it, the icon showed.
        { happens: 'In a chat, a broken picture shows beside Builtiz.', todo: 'ChatGPT takes Builtiz\'s icon only when you add Builtiz. In Plugins, press "Manage", open Builtiz and press "Delete app" at the bottom. Press "Delete app" again to confirm. ChatGPT says this deletes Builtiz and its connections for good. Then add Builtiz again from step 1, with the icon. In our test, the icon then showed in chats. You may need to press "Allow" in Builtiz again, as in step 3. We did not test that part.' },
        { happens: 'In a chat, ChatGPT shows a box, "Allow ChatGPT to use Builtiz?".', todo: 'Press "Allow once". In our test, ChatGPT showed this box before it saved a draft or scheduled a post.' },
        // Seen twice on 10 Dec 2026: about schedule_post's request to wait for the person's yes, then about the test message's own words.
        { happens: 'ChatGPT\'s box shows a red note, "Suspicious Instruction".', todo: 'Read the note. The choice in that box is still yours. In our test, ChatGPT showed this note twice. Once it was about Builtiz telling ChatGPT to wait for your yes. Once it was about words in our test message.' },
        // 10 Dec 2026: ChatGPT read "Drafts only" and would not schedule, even when asked to.
        { happens: 'ChatGPT drafts but does not schedule.', todo: 'In our test, this happened when we chose "Drafts only" for ChatGPT. In Builtiz, open Settings, then AI assistants, and change what ChatGPT may do. In our test, ChatGPT then said "Your Builtiz connection has expired". Press "Reconnect", then Allow in Builtiz.' },
        { happens: 'ChatGPT says "Your Builtiz connection has expired".', todo: 'Press "Reconnect", then Allow in Builtiz. In our test, ChatGPT showed this after we pressed Disconnect in Builtiz. It also showed it after we changed "Drafts only" to scheduling. It named Builtiz "Primary" on that card.' },
      ],
    },
    limits: [
      // Tested on the founder's Plus plan, 9 Dec 2026: the page names only that plan (Register 9 Dec, 15).
      'We tested Builtiz on ChatGPT Plus. There, ChatGPT drafted and scheduled posts. We did not test other plans.',
      "You add Builtiz in ChatGPT on the web. ChatGPT's help page says its phone apps cannot add Builtiz.",
    ],
    prompts: [
      'Turn the notes I pasted into a post for LinkedIn, and save it as a draft in Builtiz.',
      'Which of my Builtiz drafts have no time yet?',
      'Draft 2 short versions of this launch post, one for X and one for Bluesky.',
    ],
    // "…" and "Uninstall" as ChatGPT's Plugins page showed them on 10 Dec 2026.
    disconnect: 'In ChatGPT, open Plugins, press "…" beside Builtiz, then "Uninstall".',
    faq: [
      // Before setting up, then using it. What can go differently while setting up is in `connect.fixes`; the plan and
      // the phone apps are in "What ChatGPT needs" only (Register 13 Dec, 4).
      { q: 'How do I ask ChatGPT to use Builtiz?', a: 'In a new chat, type @Builtiz and pick it from the list. Then ask for what you want, such as a draft about your release.' },
      { q: 'Why does ChatGPT show "Allow ChatGPT to use Builtiz?"', a: 'That box is ChatGPT\'s own, not Builtiz\'s. Builtiz tells ChatGPT to show you the words and wait for your yes. Builtiz cannot see your chat. You can unschedule any post in Builtiz before it posts. With email notices on, you get an Undo link for a post due within 1 hour.' },
      { q: 'Is this the ChatGPT app directory?', a: 'No. You add Builtiz yourself, by its address. Builtiz is not in ChatGPT\'s directory.' },
    ],
  },
  'devin-desktop': {
    lead: 'Ask Devin Desktop, the editor once called Windsurf, to draft a post about your work. You approve it in Builtiz.',
    limits: [
      'Devin Desktop is the new name for Windsurf. Your settings for servers carry over.',
      'An admin can limit the servers a team may add to a list it chose.',
    ],
    prompts: [
      'Draft a post about the change in this repository, for Mastodon and LinkedIn.',
      'Save a draft that explains the new setting in two sentences.',
      'Show me what I have scheduled on X this week.',
    ],
    disconnect: 'Remove the builtiz lines from ~/.config/devin/mcp_config.json.',
    faq: [
      { q: 'I use Windsurf. Is this the same?', a: 'Yes. Devin Desktop is the new name for Windsurf, from the same maker.' },
      { q: 'Builtiz says "Needs authentication". What now?', a: 'Press "Authenticate" beside it in Customize, then "MCPs". Your browser opens Builtiz to sign in.' },
      { q: 'My team cannot add it. Why?', a: 'An admin may allow only servers from a list. Ask them to add Builtiz to it.' },
      { q: 'Will it post on its own?', a: 'It drafts for you to approve. Builtiz tells it to wait for your yes before it schedules, and allows at most 10 posts a day.' },
    ],
  },
  'gemini-cli': {
    lead: 'Ask Gemini CLI, in your terminal, to draft a post about the change you finished. You approve it in Builtiz.',
    limits: [
      'Gemini CLI is for paid and enterprise users only. Others now use Antigravity CLI.',
      'You run one command to add Builtiz, and sign in once in your browser.',
    ],
    prompts: [
      'Draft a post from the last five commits, for Bluesky.',
      'Read CHANGELOG.md and save a draft for the newest release.',
      'Which of my posts failed this week?',
    ],
    disconnect: 'Remove builtiz from "mcpServers" in your Gemini CLI settings.json.',
    faq: [
      { q: 'Can I use it without paying Google?', a: 'No. Free and Google One users now get Antigravity CLI instead.' },
      { q: 'How do I sign in again?', a: 'Type /mcp auth builtiz in Gemini CLI. Your browser opens Builtiz.' },
      { q: 'Does it send my code to Builtiz?', a: 'No. Builtiz gets only the drafts it writes, never your files.' },
      { q: 'Will it schedule without asking?', a: 'Builtiz tells it to ask you in the chat first. You can unschedule a post in Builtiz until it posts.' },
    ],
  },
  zed: {
    lead: 'Ask the agent in Zed to draft a post about what you built today. You approve it in Builtiz.',
    limits: [
      'Zed adds Builtiz as a remote server from its settings, with no file to edit.',
      'Zed signs in to Builtiz in your browser the first time.',
    ],
    prompts: [
      'Draft a post about the function we rewrote, for X.',
      'Save a draft that announces the new keyboard shortcut.',
      'Schedule my draft about the beta for next Monday morning.',
    ],
    disconnect: 'In Zed, open Settings, then AI, then MCP Servers, and remove Builtiz.',
    faq: [
      { q: 'Can I add it in settings.json instead?', a: 'Yes. Add builtiz under "context_servers" with its address as "url".' },
      { q: 'Why does Zed ask me to sign in?', a: 'Builtiz needs to know who you are, then you choose what Zed may do. It happens once.' },
      { q: 'Does it post without asking?', a: 'It drafts for you to approve. Builtiz tells it to wait for your yes, and you can unschedule any post in Builtiz.' },
      { q: 'What can it see in Builtiz?', a: 'Your drafts, your posts and your social accounts in Builtiz, while it is connected.' },
    ],
  },
  // Added on 14 Dec 2026 (Register 14 Dec, assistants 1 and 2), each from its maker's pages read that day. WAITS FOR THE
  // WALK: every label and limit below is read from the maker's pages, until its walk confirms or corrects it. How to
  // remove Builtiz in Grok Bot and in Grok is not on their pages: those two lines are the walk's to write.
  'muse-code': {
    lead: 'Ask Muse Code, Meta\'s coding agent, to draft a post about the change you made today. You approve it in Builtiz.',
    limits: [
      // dev.meta.ai/docs/muse-code/configuration: without "schema_version", startup fails with "malformed settings file".
      'Muse Code stops at start if its settings file has no "schema_version" line. Add Builtiz beside what is there.',
      // dev.meta.ai/docs/muse-code/extending: "MCP tools are not sandboxed."
      'Meta says tools from servers like Builtiz run outside Muse Code\'s sandbox.',
    ],
    prompts: [
      'Draft a post about the bug we fixed today, for Bluesky and Mastodon.',
      'Save a draft that sums up this branch in two sentences.',
      'Which of my drafts in Builtiz are waiting for approval?',
    ],
    disconnect: 'Run `muse mcp logout builtiz`, then remove builtiz from "mcp_servers" in ~/.config/muse/settings.json.',
    faq: [
      // Changelog 1.4.22: project servers load only once the folder is trusted.
      // WAITS FOR THE WALK: the lines .mcp.json takes (Claude Code's "type": "http" form, changelog 1.4.0).
      { q: 'Can I add it to one project only?', a: 'Yes. Put Builtiz in a .mcp.json file in that project instead. Muse Code reads it once you trust that folder.' },
      // dev.meta.ai/docs/muse-code/extending: a refused call names the exact login command to run.
      { q: 'What if Muse Code asks me to sign in again?', a: 'Run `muse mcp login builtiz` again. Muse Code names that command when Builtiz turns a call away.' },
      // muse.ai, 14 Dec 2026: "Chat with your agent using the Muse app on mobile, desktop or directly in WhatsApp".
      { q: 'Is this the Muse app?', a: 'No. Muse Code is Meta\'s agent for the terminal. The Muse app, where you chat with Meta\'s agent, is a different product.' },
      { q: 'Will Muse Code post without asking?', a: 'Builtiz tells it to show you the words and wait for your yes in its chat. Builtiz cannot see that chat, so you can also unschedule any post in Builtiz.' },
    ],
  },
  'grok-bot': {
    lead: 'Ask Grok Bot, xAI\'s agent, to draft a post about the work it did for you. You approve it in Builtiz.',
    limits: [
      // docs.grok.com/x-subscription/grok-bot: "Grok Bot is included on Premium, Super, and Ultra plans."
      'Grok Bot comes with the Premium, Super and Ultra plans, not with Plus or Free.',
      // docs.grok.com/grok-bot/computer-and-apps: the form is in the desktop app; docs.grok.com/grok-bot/faq: "the Grok
      // Bot desktop app on macOS, Windows, or Linux, or the companion app on iOS or Android".
      'You add Builtiz in the Grok Bot desktop app, on a Mac, Windows or Linux computer.',
      // docs.grok.com/grok-bot/mcp: "Planned post-beta".
      'Grok Bot\'s connectors are still in beta.',
    ],
    prompts: [
      'Draft a post about the report you finished this morning, for LinkedIn.',
      'Save a draft for X that says our new release is out.',
      'Unschedule my post for tomorrow about the beta.',
    ],
    disconnect: 'In the Grok Bot desktop app, open "Connect apps" and remove Builtiz.',
    faq: [
      // docs.grok.com/grok-bot/security/approvals-and-auto-review.
      { q: 'Why does Grok Bot ask me before it calls Builtiz?', a: 'Its own review checks calls to connectors and can ask you first, with "Allow once", "Always allow" or "Deny". That is Grok Bot\'s setting, apart from Builtiz.' },
      // docs.grok.com/grok-bot/overview: "an agent with access to a real computer in the cloud".
      { q: 'Is this Grok on grok.com?', a: 'No. Grok Bot is xAI\'s agent with its own computer in the cloud. Grok\'s chat on grok.com adds Builtiz from its own page of connectors.' },
      { q: 'Will Grok Bot post without asking?', a: 'Builtiz tells it to show you the words and wait for your yes in its chat. You can unschedule any post in Builtiz before it posts.' },
    ],
  },
  grok: {
    lead: 'Ask Grok, in a chat on grok.com, to draft a post about what you shipped. You approve it in Builtiz.',
    limits: [
      // docs.grok.com/grok/connectors: "Connectors are available to all Grok users."
      'xAI says every Grok user can add connectors such as Builtiz.',
      // docs.grok.com/grok/connectors/custom-mcp-tunneling: Grok reaches the server over the internet.
      'Grok reaches Builtiz over the internet from xAI\'s side, so nothing runs on your computer.',
    ],
    prompts: [
      'Write a short post about our new pricing page, for Bluesky and X.',
      'Save a draft that thanks our first hundred users.',
      'Show me my scheduled posts for this week.',
    ],
    disconnect: 'Open grok.com/connectors, choose Builtiz and remove it.',
    faq: [
      // grok.com/news/grok-connectors, 6 May 2026: "now live on Grok Web, iOS, and Android".
      { q: 'Can I use it on my phone?', a: 'xAI says connectors work in Grok on the web, iPhone and Android.' },
      // docs.grok.com/grok/connector-management.
      // docs.grok.com/grok/connector-management: "+ Add Connector", "Other", Team Read-Write; members then connect on
      // grok.com/connectors.
      { q: 'I use Grok Business. Who adds it?', a: 'Someone who manages your team adds it at console.x.ai, under "Grok Business", then "Connectors". Each of you then connects it on grok.com.' },
      { q: 'Will Grok post without asking?', a: 'Builtiz tells it to show you the words and wait for your yes in the chat. Builtiz cannot see that chat, so you can also unschedule any post in Builtiz.' },
    ],
  },
};
