import type { Email } from './sign-in/mailer.js';

/**
 * One piece of an email. The plain text and the HTML are both written from the same list, so they can never say
 * different things. `button` and `link` take Builtiz's own addresses only. Words from outside (an assistant's name, a
 * post's words) go in a `box`, or inside a `text`, and are never made a link here.
 */
export type EmailBlock =
  | { kind: 'text' | 'box'; text: string }
  | { kind: 'button' | 'link'; label: string; url: string };

/** A paragraph. One that leads to a button or a link ends with a colon, since the plain text shows the address there. */
export const say = (text: string): EmailBlock => ({ kind: 'text', text });
/** The one thing to do. An email has at most one, and its label says what the press does, never more. */
export const button = (label: string, url: string): EmailBlock => ({ kind: 'button', label, url });
/** Any other place to go. */
export const link = (label: string, url: string): EmailBlock => ({ kind: 'link', label, url });
/** Facts one per line, or words from outside, set apart from Builtiz's own. */
export const box = (text: string): EmailBlock => ({ kind: 'box', text });

/**
 * An email a person gets. `preview` is the line an inbox shows after the subject: Builtiz's own words, at most 90
 * characters, nothing from outside (docs/ui-copy.md, "Email").
 */
export function writeEmail(email: Omit<Email, 'text' | 'verifiedReplyTo'> & { preview: string; blocks: EmailBlock[] }): Email {
  return { ...email, text: email.blocks.map((block) => ('url' in block ? block.url : block.text)).join('\n\n') };
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escaped = (text: string): string => text.replace(/[&<>"']/g, (character) => ESCAPES[character]!);

// The app's own colors (docs/design-system.md), written on each element: mail apps drop style sheets and variables.
const INK = '#1b1d22';
const QUIET = '#676c7c';
const LINK = '#c23800';
const FONT = "font-family:Figtree,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
/** A handle has no spaces and can be longer than a phone is wide, so a sentence breaks inside a word when it must. */
const PARAGRAPH = `margin:0 0 16px;font-size:16px;line-height:24px;color:${INK};overflow-wrap:anywhere;word-break:break-word`;

function blockHtml(block: EmailBlock): string {
  switch (block.kind) {
    case 'text':
      return `<p style="${PARAGRAPH}">${escaped(block.text)}</p>`;
    case 'box':
      // A table, as the button is: Outlook on Windows draws no padding on a paragraph.
      return (
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px"><tr>` +
        `<td bgcolor="#f2f3f7" style="padding:12px 16px;background:#f2f3f7;border-radius:10px;font-size:16px;line-height:24px;color:${INK};overflow-wrap:anywhere;word-break:break-word">` +
        `${escaped(block.text).replace(/\r\n|\r|\n/g, '<br>')}</td></tr></table>`
      );
    case 'link':
      return `<p style="${PARAGRAPH}"><a href="${escaped(block.url)}" style="color:${LINK};font-weight:600">${escaped(block.label)}</a></p>`;
    case 'button':
      // Outlook on Windows draws no padding on a link, so there the cell has it (`mso-padding-alt`, read by Outlook alone);
      // everywhere else the link has it, so the whole button can be pressed.
      return (
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 12px"><tr><td bgcolor="#ff4f00" style="background:#ff4f00;border-radius:12px;mso-padding-alt:12px 24px">` +
        `<a href="${escaped(block.url)}" style="display:inline-block;padding:12px 24px;mso-padding-alt:0;font-size:16px;line-height:24px;font-weight:600;color:#111111;text-decoration:none">${escaped(block.label)}</a></td></tr></table>` +
        `<p style="margin:0 0 16px;font-size:14px;line-height:20px;color:${QUIET}">If the button does not work, open this link:<br>` +
        `<a href="${escaped(block.url)}" style="color:${LINK};word-break:break-all">${escaped(block.url)}</a></p>`
      );
  }
}

/**
 * The HTML of an email, or nothing for one written as plain text alone (a support message, the owner's own alerts).
 * `appUrl` is the web app's address with no path: the icon is served there, and the last line names it, so a person
 * sees which copy of Builtiz wrote to them.
 */
export function emailHtml(email: Email, appUrl: string): string | undefined {
  if (!email.blocks) return undefined;
  const subject = escaped(email.subject);
  // The blank characters keep an inbox from filling the rest of its line with the email's first words, said twice.
  const preview = email.preview ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escaped(email.preview)}${'&#8199;&#65279;&#847;'.repeat(60)}</div>` : '';
  return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${subject}</title>
</head>
<body style="margin:0;padding:0;background:#f2f3f7">
<div lang="en" dir="ltr" style="background:#f2f3f7;${FONT}">
${preview}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:24px 12px;${FONT}">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;text-align:left">
<tr><td style="padding:0 8px 16px;font-size:18px;line-height:32px;font-weight:600;color:${INK};${FONT}"><img src="${escaped(appUrl)}/brand/builtiz-icon.png" width="32" height="32" alt="" style="display:inline-block;vertical-align:middle;border:0;border-radius:8px;margin-right:8px"><span style="vertical-align:middle">Builtiz</span></td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid #eef0f4;border-radius:16px;padding:28px 24px 12px;${FONT}">
<h1 style="margin:0 0 16px;font-size:22px;line-height:28px;font-weight:600;color:${INK}">${subject}</h1>
${email.blocks.map(blockHtml).join('\n')}
</td></tr>
<tr><td style="padding:16px 8px 0;font-size:14px;line-height:20px;color:${QUIET};${FONT}">Sent by Builtiz at <a href="${escaped(appUrl)}" style="color:${QUIET}">${escaped(new URL(appUrl).host)}</a></td></tr>
</table>
</td></tr></table>
</div>
</body>
</html>
`;
}
