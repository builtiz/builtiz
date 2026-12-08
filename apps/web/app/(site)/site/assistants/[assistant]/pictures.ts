import type { StaticImageData } from 'next/image';
import approvalsClaude from '@/public/site/captures/approvals-claude.webp';
import approvalsClaudeCode from '@/public/site/captures/approvals-claude-code.webp';
import approvalsCodex from '@/public/site/captures/approvals-codex.webp';
import approvalsGrokBuild from '@/public/site/captures/approvals-grok-build.webp';
import approvalsVsCode from '@/public/site/captures/approvals-vs-code.webp';
import approvalsAntigravity from '@/public/site/captures/approvals-antigravity.webp';
import approvalsChatgpt from '@/public/site/captures/approvals-chatgpt.webp';
import approvalsDevinDesktop from '@/public/site/captures/approvals-devin-desktop.webp';
import approvalsGeminiCli from '@/public/site/captures/approvals-gemini-cli.webp';
import approvalsZed from '@/public/site/captures/approvals-zed.webp';

/**
 * Each assistant page's picture (Chintan, 8 Dec 2026): Builtiz's own Approvals with a sample draft marked
 * "From {assistant}", retaken by the capture job (lib/site-captures.json, `approvals-{id}`). Imported, so the build
 * knows each one's size. Taken at twice the size, shown at half. site-assistants.test.ts fails when one is missing.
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
