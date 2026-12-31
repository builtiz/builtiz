import Image from 'next/image';
import { ArrowRight, Check, Crop, FileText, Link2, UserRound, ScanText, type LucideIcon } from 'lucide-react';
import { AssistantLogo } from '@/components/assistant-logo';
import { NetworkIcon } from './network-icon';
import styles from './tools-story.module.css';

export type ToolKind = 'post' | 'image' | 'link' | 'mastodon' | 'profile' | 'skill';

export const toolDetails = {
  post: { href: '/tools/social-post-checker', title: 'Character counter', description: 'Check two versions of one post.', icon: ScanText },
  image: { href: '/tools/social-image-checker', title: 'Image checker', description: 'Check image size and descriptions.', icon: Crop },
  link: { href: '/tools/social-link-checker', title: 'Link length checker', description: 'See how each network counts links.', icon: Link2 },
  mastodon: { href: '/tools/mastodon-character-limit', title: 'Mastodon limit lookup', description: 'Find your server’s character limit.', icon: ScanText },
  profile: { href: '/tools/social-media-bio-generator', title: 'Profile Kit', description: 'Write bios and crop profile pictures.', icon: UserRound },
  skill: { href: '/tools/claude-launch-post-skill', title: 'Launch post skill', description: 'Write release posts with your assistant.', icon: FileText },
} satisfies Record<ToolKind, { href: string; title: string; description: string; icon: LucideIcon }>;

export function ToolArt({ kind }: { kind: ToolKind }) {
  return (
    <div aria-hidden="true" className={`${styles.art} ${styles[kind]}`}>
      {kind === 'post' && <>
        <div className={styles.postCard}>
          <NetworkIcon network="bluesky" className="size-6" />
          <span className={styles.lineStack}><i /><i /><i /></span>
          <span className={styles.meter}><i /></span>
          <span className={styles.check}><Check size={13} /></span>
        </div>
        <div className={`${styles.postCard} ${styles.postCardTwo}`}>
          <NetworkIcon network="linkedin" className="size-6" />
          <span className={styles.lineStack}><i /><i /><i /></span>
          <span className={styles.meter}><i /></span>
          <span className={styles.check}><Check size={13} /></span>
        </div>
        <Image className={styles.postDrawing} src="/brand/story/draft.svg" width={88} height={75} alt="" unoptimized />
      </>}
      {kind === 'image' && <>
        <div className={styles.pictureCard}>
          <div className={styles.cropFrame}>
            <Image src="/brand/story/puffin.webp" width={150} height={150} alt="" unoptimized />
          </div>
          <div className={styles.pictureFooter}><Crop size={16} /><span /><Check size={16} /></div>
        </div>
        <Image className={styles.mediaDrawing} src="/brand/story/media.svg" width={88} height={75} alt="" unoptimized />
      </>}
      {kind === 'link' && <>
        <div className={styles.urlCard}><Link2 size={22} /><span className={styles.lineStack}><i /></span></div>
        <div className={styles.linkRows}>
          <div><NetworkIcon network="x" className="size-6" /><span className={styles.meter}><i /></span><b>23</b></div>
          <div><NetworkIcon network="bluesky" className="size-6" /><span className={styles.meter}><i /></span></div>
          <div><NetworkIcon network="linkedin" className="size-6" /><span className={styles.meter}><i /></span></div>
        </div>
      </>}
      {kind === 'mastodon' && <>
        <div className={styles.serverMain}><NetworkIcon network="mastodon" className="size-14" /></div>
        <div className={styles.serverOrbit}>
          {[0, 1, 2].map(n => <div key={n}><span className={styles.lineStack}><i /><i /></span><span className={styles.check}><Check size={12} /></span></div>)}
        </div>
      </>}
      {kind === 'profile' && <>
        <div className={styles.profileCard}>
          <span className={styles.profileCover} />
          <span className={styles.avatar}><UserRound size={26} /></span>
          <span className={styles.lineStack}><i /><i /><i /></span>
        </div>
        <div className={styles.profileMarks}>
          <NetworkIcon network="bluesky" className="size-7" />
          <NetworkIcon network="linkedin" className="size-7" />
          <NetworkIcon network="instagram" className="size-7" />
        </div>
      </>}
      {kind === 'skill' && <>
        <div className={styles.skillFile}><FileText size={30} /><strong>ZIP</strong></div>
        <span className={styles.skillArrow}><ArrowRight size={26} /></span>
        <div className={styles.skillClaude}><AssistantLogo id="claude" size="directory" /></div>
        <Image className={styles.skillDrawing} src="/brand/story/templates.svg" width={94} height={79} alt="" unoptimized />
      </>}
    </div>
  );
}
