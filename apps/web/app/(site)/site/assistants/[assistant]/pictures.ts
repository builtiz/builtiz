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

/**
 * Each assistant page's picture (Chintan, 8 Dec 2026): Builtiz's own Approvals with a sample draft marked
 * "From {assistant}", retaken by the capture job (lib/site-captures.json, `approvals-{id}`). Imported, so the build
 * knows each one's size. Taken at twice the size, shown at half. site-assistants.test.ts fails when one is missing.
 * Kept in site-pictures/assistants, outside public/, so no address serves a picture of an assistant that is not shown:
 * the build gives one an address of its own only on a page it draws.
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
};
