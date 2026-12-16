'use client';

import type { AttachedMedia } from '@builtiz/contracts';
import { barsFor, carouselRatio } from '@builtiz/connectors/rules';
import { smallPicture } from '../../lib/draft-images';

/**
 * A post's images (or its video) in a preview, under its words: one image whole, two side by side, three or more in a grid of four
 * with "+2" on the last for the rest. Each network's own crop and grid differ a little; the preview says it only
 * looks close. An image's description is its text for people who cannot see it, as on the network.
 */
export function PreviewImages({ images, fit: range }: { images: readonly AttachedMedia[]; fit?: { min: number; max: number } | undefined }) {
  if (images.length === 0) return null;
  // A carousel's pictures at the first one's shape (`carouselRatio`), as the send pads them.
  const pictures = images.filter((image) => image.kind !== 'video');
  const fit = carouselRatio(pictures, range);
  const shown = images.slice(0, 4);
  const more = images.length - shown.length;
  // A network that takes only some shapes (Instagram) gets white bars where the send adds them (`barsFor`).
  const barred = fit ? shown.some((image) => image.kind !== 'video' && hasBars(image, fit)) : false;
  return (
    <>
      <div data-preview-images className={`mt-1 grid gap-0.5 overflow-hidden rounded-lg border ${shown.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
        {shown.map((image, index) => (
          <div key={image.id} className={`relative bg-muted ${shown.length === 1 ? 'max-h-72' : shown.length === 3 && index === 0 && !fit ? 'row-span-2' : 'aspect-[4/3]'}`}>
            {image.kind !== 'video' && fit && hasBars(image, fit) ? (
              <BarredImage image={image} index={index} fit={fit} single={shown.length === 1} />
            ) : image.kind === 'video' && smallPicture(image) ? (
            // Its first frame as a picture (the small copy), as the network shows a video before it plays.
            <img
              src={smallPicture(image)!}
              alt={image.description.trim() === '' ? `Video ${index + 1}` : image.description}
              loading="lazy"
              decoding="async"
              className={shown.length === 1 ? 'max-h-72 w-full object-contain' : 'absolute inset-0 size-full object-cover'}
            />
          ) : image.kind === 'video' ? (
            // Its first frame, as the network shows a video before it plays; it plays in the composer's own panel.
            <video
              src={image.url}
              preload="metadata"
              muted
              playsInline
              aria-label={image.description.trim() === '' ? `Video ${index + 1}` : image.description}
              className={shown.length === 1 ? 'max-h-72 w-full object-contain' : 'absolute inset-0 size-full object-cover'}
            />
          ) : (
            <img
              src={smallPicture(image) ?? image.url}
              alt={image.description.trim() === '' ? `Image ${index + 1}, no description` : image.description}
              loading="lazy"
              decoding="async"
              className={shown.length === 1 ? 'max-h-72 w-full object-contain' : 'absolute inset-0 size-full object-cover'}
            />
          )}
          {more > 0 && index === shown.length - 1 ? (
            <span className="absolute inset-0 flex items-center justify-center bg-foreground/55 text-title font-semibold text-card">
              <span aria-hidden="true">{`+${more}`}</span>
              <span className="sr-only">{more === 1 ? 'and 1 more image' : `and ${more} more images`}</span>
            </span>
          ) : null}
          </div>
        ))}
      </div>
      {barred ? <p className="mt-1 text-xs text-muted-foreground">{pictures.length > 1 ? CAROUSEL_FIT_NOTE : FIT_NOTE}</p> : null}
    </>
  );
}

/** Instagram's note under a preview whose pictures get white bars. */
export const FIT_NOTE = 'Instagram takes pictures from 4:5 tall to 1.91:1 wide, so white bars fill the rest.';

/** The same note under a carousel: Instagram shows every picture at the first one's shape. */
export const CAROUSEL_FIT_NOTE = "In a carousel, Instagram shows every picture at the first one's shape, so white bars fill the rest.";

/** Whether the send pads this picture with white bars. */
export function hasBars(image: Pick<AttachedMedia, 'width' | 'height'>, fit: { min: number; max: number }): boolean {
  const { across, down } = barsFor(image.width, image.height, fit);
  return across > 0 || down > 0;
}

/**
 * The picture in the frame the send makes: its own shape plus the bars, white, the whole picture inside. Alone it is
 * at most 18rem tall; in the grid it sits centred in its cell.
 */
function BarredImage({ image, index, fit, single }: { image: AttachedMedia; index: number; fit: { min: number; max: number }; single: boolean }) {
  const { across, down } = barsFor(image.width, image.height, fit);
  const ratio = (image.width + across) / (image.height + down);
  const width = single ? `min(100%, calc(18rem * ${ratio.toFixed(4)}))` : `min(100%, ${(75 * ratio).toFixed(2)}%)`;
  return (
    <div className={single ? 'flex justify-center' : 'absolute inset-0 flex items-center justify-center'}>
      <div data-white-bars className="flex items-center justify-center bg-white" style={{ aspectRatio: `${image.width + across} / ${image.height + down}`, width }}>
        <img
          src={smallPicture(image) ?? image.url}
          alt={image.description.trim() === '' ? `Image ${index + 1}, no description` : image.description}
          loading="lazy"
          decoding="async"
          className="size-full object-contain"
        />
      </div>
    </div>
  );
}
