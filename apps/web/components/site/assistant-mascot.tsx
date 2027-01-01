import { NewAssistant } from '@/components/new-assistant';
import Link from 'next/link';
import Image from 'next/image';
import { AssistantLogo } from '@/components/assistant-logo';
import { assistantOrder } from '@/lib/assistant-search';
import { ASSISTANTS, isShown } from '@/lib/site-assistants';
import styles from './assistant-mascot.module.css';

type Guide = { id: string; name: string; href: string };

/** A private preview may include proposed guides. Only current clients belong in the artwork. */
export function featuredGuides(guides: Guide[]) {
  const now = new Date();
  const verified = new Set(ASSISTANTS.filter(one => isShown(one, now)).map(one => one.id));
  return assistantOrder(guides.filter(guide => verified.has(guide.id))).slice(0, 4);
}

export function AssistantMascot({ guides, eager = false }: { guides: Guide[]; eager?: boolean }) {
  if (!guides.length) return null;
  return (
    <nav className={styles.scene} aria-label="AI assistant setup guides" data-assistant-mascot="">
      <Image className={styles.puffin} src="/brand/story/puffin.webp" alt="" width={960} height={960}
        loading={eager ? 'eager' : 'lazy'} unoptimized />
      {guides.map(guide => (
        <Link key={guide.id} href={guide.href} prefetch={false} className={styles.guide}>
          <span className={styles.tile}><AssistantLogo id={guide.id} size="directory" /></span>
          <span className={styles.label}>{guide.name}</span>
          <NewAssistant id={guide.id} decorative className="absolute -top-2 -right-1 ring-2 ring-white" />
        </Link>
      ))}
    </nav>
  );
}
