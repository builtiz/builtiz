/**
 * One plain address, lower-cased before it is checked, so the per-address email cap counts one inbox once: ASCII
 * letters, digits and `. _ + -` before the @, and dot-separated names after it. Nothing a mail library would read as
 * a list or a name, and no control, invisible or fullwidth character (an international domain is written in its
 * xn-- form).
 */
export const SIGNUP_EMAIL = /^[a-z0-9._+-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
