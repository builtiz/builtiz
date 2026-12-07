import { Schibsted_Grotesk } from 'next/font/google';

/**
 * The app's font, served from the app's own address so no browser calls a font service. Two loaders of the same
 * font share one file. The root layout's never preloads it, so builtiz.com, whose pages use the brand's type
 * (app/(site)/layout.tsx), does not fetch it; the app's and the sign-in screens' layouts preload it.
 */
export const appFontLazy = Schibsted_Grotesk({ subsets: ['latin'], display: 'swap', variable: '--font-schibsted', preload: false });
