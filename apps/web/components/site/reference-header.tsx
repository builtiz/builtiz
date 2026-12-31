import Image from 'next/image';
import type { ReactNode } from 'react';
import { FileCheck2, FolderMinus, ReceiptText, ShieldCheck } from 'lucide-react';
import styles from './reference-header.module.css';

const documents = {
  privacy: ShieldCheck,
  terms: FileCheck2,
  refunds: ReceiptText,
  deletion: FolderMinus,
};

export type PolicyArt = keyof typeof documents;
type Art = PolicyArt | 'pricing' | 'signup' | 'puffin';

/** Compact enough to reach a price, contact or policy summary without a long scroll. */
export function ReferenceHeader({ art, title, titleId, children }: {
  art: Art;
  title: string;
  titleId?: string;
  children: ReactNode;
}) {
  const Stamp = art === 'pricing' || art === 'signup' || art === 'puffin' ? null : documents[art];
  return (
    <header className={styles.hero} data-policy={Stamp ? '' : undefined}>
      <div className={styles.inner}>
        <h1 id={titleId}>{title}</h1>
        <div className={styles.copy}>{children}</div>
        <div className={styles.art} aria-hidden="true">
          <svg viewBox="0 0 530 250" fill="none" className={styles.trail}>
            <path d="M4 159C88 260 204 90 130 100C68 108 135 307 393 151S461 23 417 78S530 178 610 78" stroke="white" strokeWidth="4" strokeDasharray="8 11" strokeLinecap="round" />
          </svg>
          {Stamp ? (
            <div className={styles.paper}>
              <span /><span /><span />
              <Stamp />
            </div>
          ) : (
            <Image alt="" src={`/brand/story/${art}.webp`} width={840} height={560} unoptimized loading="eager" />
          )}
        </div>
      </div>
    </header>
  );
}
