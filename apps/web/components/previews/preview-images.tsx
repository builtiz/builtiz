'use client';

import type { AttachedMedia } from '@builtiz/contracts';

/**
 * A post's images (or its video) in a preview, under its words: one image whole, two side by side, three or more in a grid of four
 * with "+2" on the last for the rest. Each network's own crop and grid differ a little; the preview says it only
 * looks close. An image's description is its text for people who cannot see it, as on the network.
 */
export function PreviewImages({ images }: { images: readonly AttachedMedia[] }) {
  if (images.length === 0) return null;
  const shown = images.slice(0, 4);
  const more = images.length - shown.length;
  return (
    <div data-preview-images className={`mt-1 grid gap-0.5 overflow-hidden rounded-lg border ${shown.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
      {shown.map((image, index) => (
        <div key={image.id} className={`relative bg-muted ${shown.length === 1 ? 'max-h-72' : shown.length === 3 && index === 0 ? 'row-span-2' : 'aspect-[4/3]'}`}>
          {image.kind === 'video' ? (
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
              src={image.url}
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
  );
}
