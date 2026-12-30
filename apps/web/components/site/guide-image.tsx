import { ZoomIn } from 'lucide-react';
import Image, { type StaticImageData } from 'next/image';
import captures from '@/lib/site-captures.json';
import { GuideImageZoom } from './guide-image-zoom';

type Described = { capture: string; alt?: never } | { capture?: never; alt: string };
type Cut = { image: StaticImageData; capture: string };
type Picture = { image: StaticImageData; label: string; cuts?: { tablet: Cut; phone: Cut } } & Described;

function describe({ capture, alt: description }: Described): string {
  const alt = description ?? captures.captures.find((item) => item.id === capture)?.alt;
  if (!alt) throw new Error(`Missing capture description for ${capture}`);
  return alt;
}

/** A picture's size in the app: it is taken at twice the size. */
const appWidth = (image: StaticImageData) => Math.round(image.width / 2);

/** The widest a picture is drawn enlarged. Any wider and it is soft on a sharp screen, with most of it out of view. */
const largestWidth = (image: StaticImageData) => Math.round(appWidth(image) * 1.4);

/**
 * A picture of the app that opens larger. `cuts` are parts of a wide picture that take its place, on the page and
 * enlarged, where the whole would be too small to read: `tablet` from 40rem, `phone` under it, the whole from 64rem.
 */
export function GuideImage({ image, label, cuts, ...described }: Picture) {
  const pictures = cuts
    ? [
        { image, alt: describe(described), shown: 'hidden lg:block' },
        { image: cuts.tablet.image, alt: describe(cuts.tablet), shown: 'hidden sm:block lg:hidden' },
        { image: cuts.phone.image, alt: describe(cuts.phone), shown: 'sm:hidden' },
      ]
    : [{ image, alt: describe(described), shown: '' }];
  return (
    <GuideImageZoom
      href={image.src}
      width={appWidth(image)}
      tabletWidth={cuts ? appWidth(cuts.tablet.image) : undefined}
      phoneWidth={cuts ? appWidth(cuts.phone.image) : undefined}
      largest={largestWidth(image)}
      thumbnail={
        <>
          <span className="sr-only">{label}</span>
          {pictures.map(({ image, alt, shown }) => (
            <Image key={image.src} src={image} width={appWidth(image)} height={Math.round(image.height / 2)} alt={alt} unoptimized className={`h-auto w-full rounded-panel ${shown}`} />
          ))}
          <span className="absolute -right-2 -bottom-2 rounded-full bg-card p-2 shadow-card group-hover/zoom:bg-secondary">
            <ZoomIn aria-hidden="true" className="size-4" />
          </span>
        </>
      }
      preview={pictures.map(({ image, alt, shown }) => (
        // Never smaller than in the app, so its words can be read. A picture wider than the screen moves under a finger.
        <Image key={image.src} src={image} alt={alt} unoptimized className={`mx-auto h-auto w-full rounded-xl shadow-card ${shown}`} style={{ minWidth: `clamp(${appWidth(image)}px, var(--enlarged, 0px), ${largestWidth(image)}px)`, maxWidth: largestWidth(image) }} />
      ))}
    />
  );
}
