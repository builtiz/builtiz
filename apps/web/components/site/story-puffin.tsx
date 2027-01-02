import Image from 'next/image';

// Share the largest visible slot across the hero, assistant guides and examples.
// That lets the browser reuse one image as a reader moves down the page.
export function StoryPuffin({ className, eager = false, compact = false }: {
  className?: string;
  eager?: boolean;
  compact?: boolean;
}) {
  return (
    <Image
      className={className}
      src="/brand/story/puffin.webp"
      alt=""
      width={960}
      height={960}
      sizes={compact
        ? 'min(30vw, 256px)'
        : '(max-width: 540px) calc(73vw - 28px), 440px'}
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager && !compact ? 'high' : undefined}
    />
  );
}
