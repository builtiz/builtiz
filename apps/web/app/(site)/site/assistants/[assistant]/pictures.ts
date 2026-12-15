import type { StaticImageData } from 'next/image';
import approvalsClaude from '@/site-pictures/assistants/approvals-claude.webp';
import approvalsClaudeCode from '@/site-pictures/assistants/approvals-claude-code.webp';
import approvalsCodex from '@/site-pictures/assistants/approvals-codex.webp';
import approvalsGrokBuild from '@/site-pictures/assistants/approvals-grok-build.webp';
import approvalsVsCode from '@/site-pictures/assistants/approvals-vs-code.webp';
import approvalsAntigravity from '@/site-pictures/assistants/approvals-antigravity.webp';
import approvalsChatgpt from '@/site-pictures/assistants/approvals-chatgpt.webp';
import approvalsDevinDesktop from '@/site-pictures/assistants/approvals-devin-desktop.webp';
import approvalsGeminiCli from '@/site-pictures/assistants/approvals-gemini-cli.webp';
import approvalsZed from '@/site-pictures/assistants/approvals-zed.webp';
import approvalsMuseCode from '@/site-pictures/assistants/approvals-muse-code.webp';
import approvalsGrokBot from '@/site-pictures/assistants/approvals-grok-bot.webp';
import approvalsGrok from '@/site-pictures/assistants/approvals-grok.webp';
import approvalsClaudePhone from '@/site-pictures/assistants/approvals-claude-phone.webp';
import approvalsClaudeCodePhone from '@/site-pictures/assistants/approvals-claude-code-phone.webp';
import approvalsCodexPhone from '@/site-pictures/assistants/approvals-codex-phone.webp';
import approvalsChatgptPhone from '@/site-pictures/assistants/approvals-chatgpt-phone.webp';
import allowChatgpt from '@/site-pictures/assistants/allow-chatgpt.webp';
import allowClaude from '@/site-pictures/assistants/allow-claude.webp';
import allowClaudeCode from '@/site-pictures/assistants/allow-claude-code.webp';
import allowCodex from '@/site-pictures/assistants/allow-codex.webp';
import chatChatgpt from '@/site-pictures/assistants/chat-chatgpt.webp';
import chatClaude from '@/site-pictures/assistants/chat-claude.webp';
import chatClaudeCode from '@/site-pictures/assistants/chat-claude-code.webp';
import formChatgpt from '@/site-pictures/assistants/form-chatgpt.webp';

/**
 * Each assistant page's picture (8 Dec 2026): Builtiz's own Approvals with a sample draft marked
 * "From {assistant}", retaken by the capture job (lib/site-captures.json, `approvals-{id}`). Imported, so the build
 * knows each one's size. Taken at twice the size, shown at half. site-assistants.test.ts fails when one is missing.
 * Kept in site-pictures/assistants, outside public/, so no plain address (builtiz.com/captures/...) serves one. The
 * build still copies every imported picture to /_next/static/media/approvals-{id}.{hash}.webp, shown or not: nothing
 * links to a hidden one and its hash cannot be guessed, but it is not unreachable. A dynamic import would not change
 * that, since the bundler emits the file either way.
 */
export const ASSISTANT_PICTURES: Record<string, StaticImageData> = {
  'claude': approvalsClaude,
  'claude-code': approvalsClaudeCode,
  'codex': approvalsCodex,
  'grok-build': approvalsGrokBuild,
  'vs-code': approvalsVsCode,
  'antigravity': approvalsAntigravity,
  'chatgpt': approvalsChatgpt,
  'devin-desktop': approvalsDevinDesktop,
  'gemini-cli': approvalsGeminiCli,
  'zed': approvalsZed,
  'muse-code': approvalsMuseCode,
  'grok-bot': approvalsGrokBot,
  'grok': approvalsGrok,
};

/**
 * The same Approvals at a phone's width (`approvals-{id}-phone`, taken at 390 px), drawn under 640 px so its words can be
 * read (the 13 Dec site audit). For each page whose steps are in the form you copy and see; the others keep the wide one.
 */
export const APPROVALS_PHONE_PICTURES: Record<string, StaticImageData> = {
  'claude': approvalsClaudePhone,
  'claude-code': approvalsClaudeCodePhone,
  'codex': approvalsCodexPhone,
  'chatgpt': approvalsChatgptPhone,
};

/**
 * Builtiz's own Allow screen, for each page whose steps are in the form you copy and see (Register 10 Dec, 9): the
 * screen as the assistant opens it, on the sample account, retaken by the capture job (`allow-{id}`). Kept outside
 * public/ like the pictures above.
 */
export const ALLOW_PICTURES: Record<string, StaticImageData> = {
  'claude': allowClaude,
  'claude-code': allowClaudeCode,
  'codex': allowCodex,
  'chatgpt': allowChatgpt,
};

/**
 * The assistant's own screens (Register 10 Dec, 10), taken by hand in a walk, not by the capture job: its form with the
 * fields to fill marked (`form-{id}`, for the `path` step's `picture`), and a real chat (`chat-{id}`, for `connect.chat`).
 * Their words and dates are in lib/site-assistant-pages.ts. Kept outside public/ like the pictures above.
 */
export const FORM_PICTURES: Record<string, StaticImageData> = {
  'chatgpt': formChatgpt,
};

export const CHAT_PICTURES: Record<string, StaticImageData> = {
  'claude': chatClaude,
  'claude-code': chatClaudeCode,
  'chatgpt': chatChatgpt,
};
