'use client';

import type { PostNetwork } from '@builtiz/connectors/rules';
import { RULES } from '@builtiz/connectors/rules';
import type { ApprovalDraft, SocialAccount } from '@builtiz/contracts';
import { LinkCard } from '@/components/composer-preview';
import { NetworkIcon } from '@/components/network-mark';
import { previewFor } from '@/components/previews';
import { PreviewImages } from '@/components/previews/preview-images';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { imagesOn } from '@/lib/draft-images';
import { limitsOf } from '@/lib/network-words';
import { shownName } from '@/lib/shown-name';

/**
 * An Approvals row's post as each chosen account shows it, one tab an account, opened with "Show all". Loaded with the
 * first "Show all", never with the page. One account needs no tabs. Under the words, what the composer shows there:
 * the images that network gets, else the card it draws for the first link.
 */
export function ApprovalPreviews({ draft, chosen, label, videoTitle }: { draft: ApprovalDraft; chosen: readonly SocialAccount[]; label: string; videoTitle?: string }) {
  if (chosen.length === 0) return null;
  const pictured = { media: draft.media ?? [], mediaChoices: draft.mediaChoices ?? {} };
  const preview = (account: SocialAccount) => {
    const network = account.network as PostNetwork;
    const Preview = previewFor(network);
    const own = draft.versions[account.network];
    const words = own ?? draft.text;
    const images = imagesOn(network, pictured);
    return (
      <Preview
        extra={
          images.length > 0 ? (
            <PreviewImages images={images} fit={RULES[network].images?.fit?.ratio} />
          ) : (
            <LinkCard network={network} words={words} textMax={limitsOf([account], pictured)[network]} />
          )
        }
        item={{
          key: `${draft.id}-${account.id}`,
          network,
          account,
          words,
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
