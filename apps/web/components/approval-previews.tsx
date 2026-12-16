'use client';

import type { PostNetwork } from '@builtiz/connectors/rules';
import { RULES } from '@builtiz/connectors/rules';
import type { ApprovalDraft, SocialAccount } from '@builtiz/contracts';
import { NetworkIcon } from '@/components/network-mark';
import { previewFor } from '@/components/previews';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { shownName } from '@/lib/shown-name';

/**
 * An Approvals row's post as each chosen account shows it, one tab an account, opened with "Show all". Loaded with the
 * first "Show all", never with the page. One account needs no tabs.
 */
export function ApprovalPreviews({ draft, chosen, label, videoTitle }: { draft: ApprovalDraft; chosen: readonly SocialAccount[]; label: string; videoTitle?: string }) {
  if (chosen.length === 0) return null;
  const preview = (account: SocialAccount) => {
    const network = account.network as PostNetwork;
    const Preview = previewFor(network);
    const own = draft.versions[account.network];
    return (
      <Preview
        item={{
          key: `${draft.id}-${account.id}`,
          network,
          account,
          words: own ?? draft.text,
          formatted: own !== undefined ? (draft.formattedVersions ?? []).includes(account.network) : (draft.formatted ?? false),
          ...(network === 'youtube' && videoTitle ? { videoTitle } : {}),
        }}
      />
    );
  };
  if (chosen.length === 1) return preview(chosen[0]!);
  // A network with two accounts names each tab by its account.
  const shared = (account: SocialAccount) => chosen.filter((other) => other.network === account.network).length > 1;
  return (
    <Tabs defaultValue={chosen[0]!.id} className="flex flex-col gap-2">
      <TabsList aria-label={label} className="h-auto max-w-full flex-wrap justify-start bg-secondary">
        {chosen.map((account) => (
          <TabsTrigger key={account.id} value={account.id} className="gap-1.5 pointer-coarse:h-11">
            <NetworkIcon network={account.network} className="size-3.5" />
            {shared(account) ? `${RULES[account.network].name}, ${shownName(account)}` : RULES[account.network].name}
          </TabsTrigger>
        ))}
      </TabsList>
      {chosen.map((account) => (
        <TabsContent key={account.id} value={account.id}>
          {preview(account)}
        </TabsContent>
      ))}
    </Tabs>
  );
}
