import { Fredoka, Schibsted_Grotesk } from 'next/font/google';

/**
 * The app's font, served from the app's own address so no browser calls a font service. The root layout's loader
 * never preloads it, so builtiz.com, whose pages use the brand's type (app/(site)/layout.tsx), does not fetch it; the
 * app's and the sign-in screens' layouts call the loader again with preloading. The two calls name one family but
 * two copies of the same file: the app fetches only the preloaded copy because the layout's stylesheet comes after
 * the root's. Keep the options of the calls the same.
 */
export const appFontLazy = Schibsted_Grotesk({ subsets: ['latin'], display: 'swap', variable: '--font-schibsted', preload: false });

// Available to the workspace's dialogs as well as the main surface. Public pages load their own weights.
export const displayLazy = Fredoka({ subsets: ['latin'], weight: ['600'], display: 'swap', variable: '--font-fredoka', preload: false });
