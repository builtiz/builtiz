import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { NetworkIcon } from '@/components/site/network-icon';
import { StateBadge } from '@/components/post-state';
import { STANDALONE_LINK } from '@/components/site/site-pieces';
import styles from './tour.module.css';

/** Both possible answers are available without JavaScript. This example never changes a real post. */
export function DeliveryDecision() {
  return (
    <section className={styles.recovery} aria-labelledby="delivery-decision">
      <div>
        <Image src="/brand/story/approval.svg" alt="" width={106} height={89} className={styles.recoveryArt} unoptimized />
        <h2 id="delivery-decision">What if delivery is uncertain?</h2>
        <p>Check the affected account before sending anything again. Try each answer to see how you would record what you found.</p>
        <Link href="/support#before-writing" className={STANDALONE_LINK}>Get help with a post <ArrowRight aria-hidden="true" className="ml-2 size-4 shrink-0" /></Link>
      </div>
      <div className={styles.recoveryCard}>
        <div className={styles.recoveryHeader}>
          <NetworkIcon network="discord" className="size-6 shrink-0" />
          <div>
            <strong>Discord #crew</strong>
            <p>Sample delivery check</p>
          </div>
          <StateBadge state="checking" needsYou />
        </div>
        <p className={styles.recoveryQuestion}>You checked the Discord channel. Did the crew reminder appear?</p>
        <details name="sample-delivery-decision" className={styles.recoveryOption}>
          <summary>Yes, I can see the post <ChevronDown aria-hidden="true" size={18} /></summary>
          <div>
            <StateBadge state="posted" />
            <p>Choose “It's on Discord” in Builtiz to mark this post as delivered. There’s no need to send it again.</p>
          </div>
        </details>
        <details name="sample-delivery-decision" className={styles.recoveryOption}>
          <summary>I can't find the post <ChevronDown aria-hidden="true" size={18} /></summary>
          <div>
            <StateBadge state="failed" deliveryUnconfirmed />
            <p>Choose “It's not there” after checking. The post may still appear. Check Discord before scheduling it again.</p>
          </div>
        </details>
        <p className={styles.recoveryNote}>A fictional example. Nothing is posted or marked as delivered here.</p>
      </div>
    </section>
  );
}
