import { CheckerPage } from '@/components/site/checker-page';
import { PhotoChecker } from '@/components/site/photo-checker';
import { TextLink } from '@/components/site/text-link';
import { pageMetadata } from '@/lib/site-map';
import { scenarios } from '@/lib/publishing-scenarios';

const href = '/tools/social-image-checker';
export const metadata = pageMetadata(href);

export default function SocialImageCheckerPage() {
  const example = scenarios.find((item) => item.id === 'shop-hours');
  return (
    <CheckerPage
      href={href}
      title="Social media image checker"
      lead="Compare one JPEG or PNG across five networks. Check its size, dimensions and description for free, without uploading it or signing in."
      questions={[
        {
          question: 'What makes a good image description?',
          answer: <>
            <p>Describe the details a reader needs if they can’t see the photo. For a sign about new opening hours, include the days and times.</p>
            <blockquote className="border-l-2 border-input-edge pl-4">{example?.imageDescription}</blockquote>
            <p><TextLink href="/use-cases#shop-hours">See both café announcements.</TextLink></p>
          </>,
        },
        {
          question: 'Can I use one description everywhere?',
          answer: <p>Check each network’s limit before copying your description. For Telegram, put essential details in the caption because Builtiz doesn’t send a separate image description there.</p>,
        },
      ]}
    >
      <PhotoChecker />
    </CheckerPage>
  );
}
