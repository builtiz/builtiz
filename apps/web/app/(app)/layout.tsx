import { Fredoka, Schibsted_Grotesk } from 'next/font/google';
import { Suspense, type ReactNode } from 'react';
import { ConnectDialogHost } from '@/components/connect-dialog-host';
import { DeletionPendingBanner } from '@/components/deletion-pending-banner';
import { EmailRefusedBanner } from '@/components/email-refused-banner';
import { LeavingAnnouncer } from '@/components/leaving-announcer';
import { NameDialogHost } from '@/components/name-dialog-host';
import { NetworkReturn } from '@/components/network-return';
import { ReconnectBanner } from '@/components/reconnect-banner';
import { SessionGate } from '@/components/session-gate';
import { SideMenu } from '@/components/side-menu';
import { AppToaster } from '@/components/app-toaster';
import { ErrorReports } from '@/components/error-reports';

/** The app's font, preloaded on these screens (app/app-font.ts says why the root layout does not). */
const appFont = Schibsted_Grotesk({ subsets: ['latin'], display: 'swap', variable: '--font-schibsted' });

// The guides’ display face is only used for the destination and section names.
const display = Fredoka({ subsets: ['latin'], weight: ['600'], display: 'swap', variable: '--font-fredoka', preload: false });

/** The frame of every place in the app: the menu, and the place beside it. The sign-in screens have no menu. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {/* Errors on these screens go to Sentry when the build has its address; the public pages never load it. */}
      <ErrorReports />
      <SessionGate>
        <div data-workspace className={`${appFont.variable} ${display.variable} flex min-h-dvh flex-col md:flex-row`}>
          {/* The menu reads the address, which is known only in the browser. */}
          <Suspense>
            <SideMenu />
          </Suspense>
          <main id="main" className="flex min-w-0 flex-1 flex-col gap-3 p-3 md:py-3.5 md:pr-4 md:pl-1">
            {/* Seen from every place: a social account that needs reconnecting holds its posts until the person acts. */}
            <DeletionPendingBanner />
            <ReconnectBanner />
            <EmailRefusedBanner />
            {children}
          </main>
          {/* Back from a network's own sign-in page (LinkedIn): says what happened, once. It reads the address. */}
          <Suspense>
            <NetworkReturn />
          </Suspense>
          {/* The one connect form: it opens over the place the person is in, and loads its code only then. */}
          <ConnectDialogHost />
          {/* Naming a channel the network does not name (Discord): asked once after connecting, and from its row. */}
          <NameDialogHost />
          <LeavingAnnouncer />
          <AppToaster />
        </div>
      </SessionGate>
    </>
  );
}
