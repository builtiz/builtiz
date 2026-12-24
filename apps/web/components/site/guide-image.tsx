import { ZoomIn } from 'lucide-react';
import Image, { type StaticImageData } from 'next/image';
import captures from '@/lib/site-captures.json';
import { GuideImageZoom } from './guide-image-zoom';

type Picture = { image: StaticImageData; label: string; explicitLink?: boolean }
  & ({ capture: string; alt?: never } | { capture?: never; alt: string });

export function GuideImage({ image, capture, label, alt: description, explicitLink = false }: Picture) {
  const alt = description ?? captures.captures.find((item) => item.id === capture)?.alt;
  if (!alt) throw new Error(`Missing capture description for ${capture}`);
  const width = Math.round(image.width / 2);
  return (
    <GuideImageZoom
      href={image.src}
      width={width}
      thumbnail={
        <>
          {explicitLink ? null : <span className="sr-only">{label}</span>}
          <Image src={image} width={width} height={Math.round(image.height / 2)} alt={alt} unoptimized className="h-auto w-full rounded-panel" />
          {explicitLink ? null : (
            <span className="absolute -right-2 -bottom-2 rounded-full bg-card p-2 shadow-card group-hover/zoom:bg-secondary">
              <ZoomIn aria-hidden="true" className="size-4" />
            </span>
          )}
        </>
      }
      zoomLink={explicitLink ? <><ZoomIn aria-hidden="true" className="size-4 shrink-0" />{label}</> : undefined}
      preview={
        <Image src={image} alt={alt} unoptimized className="mx-auto h-auto max-h-[calc(100dvh-8rem)] w-auto max-w-full rounded-xl object-contain" />
      }
    />
  );
}
