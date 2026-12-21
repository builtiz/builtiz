import { NetworkIcon } from '@/components/site/network-icon';
import { AssistantLogo } from '@/components/site/assistant-logo';
import type { FooterLink } from '@/lib/site-map';

/** A network's mark or an assistant's maker's logo before its name; nothing for the site's own pages. */
export function SiteMark({ mark }: { mark: FooterLink['mark'] }) {
  if (!mark) return null;
  return 'network' in mark ? <NetworkIcon network={mark.network} className="size-4" /> : <AssistantLogo id={mark.assistant} size="footer" />;
}
