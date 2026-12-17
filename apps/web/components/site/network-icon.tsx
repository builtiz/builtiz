import Image from 'next/image';
import { NetworkIcon as SharedNetworkIcon } from '@/components/network-mark';
import instagram from '@/site-pictures/networks/instagram-glyph.webp';

/**
 * The public site pairs each mark with its name. Instagram's gradient glyph is separate from the app's ink mark.
 * Source: https://www.meta.com/brand/resources/instagram/instagram-brand/ (Static Glyph, Gradient Glyph).
 * Scaled proportionally to 3× the largest 28 px slot and packaged as lossless WebP.
 */
export function NetworkIcon(props: Parameters<typeof SharedNetworkIcon>[0]) {
  if (props.network !== 'instagram') return <SharedNetworkIcon {...props} />;
  return (
    <Image src={instagram} alt="" aria-hidden="true" width={28} height={28} unoptimized className={`shrink-0 ${props.className ?? 'size-3'}`} />
  );
}
