/**
 * What `cn` knows beyond Tailwind's own classes. Compiled ahead of time into `cn-tables.generated.ts`, so the app
 * ships ready tables, as the `cn` package does for its default ones. After a change here, run
 * `pnpm --filter @builtiz/web cn-tables`; a test fails while the two disagree.
 */

/**
 * The text sizes named in `app/globals.css` (`--text-<name>`). Unknown to `cn`, it read `text-body` as a colour: a
 * button's `text-primary-foreground` dropped its 13 px, and `text-body` and `text-lead` were both kept. A test checks
 * this list against the stylesheet.
 */
export const TEXT_SIZES = ['body', 'lead', 'title', 'display', 'hero', 'hero-phone', 'heading', 'landing', 'landing-phone', 'step', 'promise', 'statement'];

/**
 * The named sizes get a group of their own that overrides the other sizes both ways. In `font-size` itself they would
 * also drop a `leading-*` written before them, which Tailwind 4 keeps: a dialog title's `leading-none` would go.
 */
export const CN_EXTENSION = {
  extend: {
    classGroups: { 'named-size': [{ text: TEXT_SIZES }] },
    conflictingClassGroups: { 'named-size': ['font-size'], 'font-size': ['named-size'] },
  },
};
