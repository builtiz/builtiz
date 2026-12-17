import { ZoomIn } from 'lucide-react';
import Image, { type StaticImageData } from 'next/image';
import captures from '@/lib/site-captures.json';

export function GuideImage({ image, capture, label }: { image: StaticImageData; capture: string; label: string }) {
  const alt = captures.captures.find((item) => item.id === capture)?.alt;
  if (!alt) throw new Error(`Missing capture description for ${capture}`);
  const width = Math.round(image.width / 2);
  return (
    <a href={image.src} className="group/zoom relative mx-auto block w-full cursor-zoom-in rounded-panel bg-card shadow-lift" style={{ maxWidth: width }}>
      <span className="sr-only">{label}</span>
      <Image src={image} width={width} height={Math.round(image.height / 2)} alt={alt} unoptimized className="h-auto w-full rounded-panel" />
      <span className="absolute -right-2 -bottom-2 rounded-full bg-card p-2 shadow-card group-hover/zoom:bg-secondary">
        <ZoomIn aria-hidden="true" className="size-4" />
      </span>
    </a>
  );
}
