'use client';

import type { PostNetwork } from '@builtiz/connectors/rules';
import { RULES } from '@builtiz/connectors/rules';
import type { ApprovalDraft, SocialAccount } from '@builtiz/contracts';
import { NetworkIcon } from '@/components/network-mark';
import { previewFor } from '@/components/previews';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

/**
 * Inside an Approvals row's "Show all": the post as each chosen network shows it, one network at a time, from the
 * composer's own previews (each network's own words where it has them). Loaded with the first "Show all", not with
 * the page. The words themselves are shown in full above it: a preview folds as its network does.
 */
export function ApprovalPreviews({ draft, chosen, label }: { draft: ApprovalDraft; chosen: readonly SocialAccount[]; label: string }) {
  // One preview per network, with its first chosen account's name and picture.
  const networks = [...new Map(chosen.map((account) => [account.network, account])).values()];
  if (networks.length === 0) return null;
  return (
    <Tabs defaultValue={networks[0]!.network} className="flex flex-col gap-2">
      <TabsList aria-label={label} className="h-auto max-w-full flex-wrap justify-start bg-secondary">
        {networks.map((account) => (
          <TabsTrigger key={account.network} value={account.network} className="gap-1.5 pointer-coarse:h-11">
            <NetworkIcon network={account.network} className="size-3.5" />
            {RULES[account.network].name}
          </TabsTrigger>
        ))}
      </TabsList>
      {networks.map((account) => {
        const network = account.network as PostNetwork;
        const Preview = previewFor(network);
        return (
          <TabsContent key={network} value={network}>
            <Preview item={{ key: `${draft.id}-${network}`, network, account, words: draft.versions[account.network] ?? draft.text, formatted: draft.versions[account.network] !== undefined ? (draft.formattedVersions ?? []).includes(account.network) : (draft.formatted ?? false) }} />
          </TabsContent>
        );
      })}
    </Tabs>
  );
}
