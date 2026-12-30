import type { StaticImageData } from 'next/image';
import approvalsClaudePhone from '@/site-pictures/assistants/approvals-claude-phone.webp';
import approvalsClaudeCodePhone from '@/site-pictures/assistants/approvals-claude-code-phone.webp';
import approvalsCodexPhone from '@/site-pictures/assistants/approvals-codex-phone.webp';
import approvalsChatgptPhone from '@/site-pictures/assistants/approvals-chatgpt-phone.webp';
import allowChatgpt from '@/site-pictures/assistants/allow-chatgpt.webp';
import allowClaude from '@/site-pictures/assistants/allow-claude.webp';
import allowClaudeCode from '@/site-pictures/assistants/allow-claude-code.webp';
import allowCodex from '@/site-pictures/assistants/allow-codex.webp';
import formChatgpt from '@/site-pictures/assistants/form-chatgpt.webp';

/**
 * Builtiz's own Approvals with a sample draft marked "From {assistant}", as a 390 px phone lays it out (`approvals-{id}-phone`
 * in lib/site-captures.json, retaken by the capture job). The "Launch" example shows it at every width. An assistant's is
 * added with its walk, when its steps take the form you copy and see. Imported, so the build knows each one's size. Taken
 * at twice the size, shown at half. site-assistants.test.ts fails when a shown page has none. Kept in
 * site-pictures/assistants, outside public/, so no plain address (builtiz.com/captures/...) serves one. The build copies
 * every imported picture to /_next/static/media/, shown or not, so import only what a page draws.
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
 * Only the setup form is shown. Keep the real chats as dated verification records
 * (connect.chat in lib/site-assistant-pages.ts). Importing them here would publish their draft links.
 */
export const FORM_PICTURES: Record<string, StaticImageData> = {
  'chatgpt': formChatgpt,
};
