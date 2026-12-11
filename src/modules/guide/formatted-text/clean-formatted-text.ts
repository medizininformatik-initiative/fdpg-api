import * as sanitizeHtml from 'sanitize-html';

/**
 * The formatting Admin may use in the guide and the statements (FDPG-6, W-4 decision 14: "Formatting only in the
 * guide and statements"). It is what the web app's text editor (`FdpgTextEditor.vue`, Quill) produces: paragraphs,
 * headings 1 to 3, bold, italic, underline, links and lists. Quill writes every list as `<ol>` and marks bullets
 * with `data-list="bullet"` on the item.
 */
const FORMATTED_TEXT_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ['p', 'br', 'h1', 'h2', 'h3', 'strong', 'em', 'u', 'a', 'ol', 'ul', 'li'],
  allowedAttributes: {
    a: ['href', 'target', 'rel'],
    li: ['data-list'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesAppliedToAttributes: ['href'],
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  transformTags: {
    // Every link opens in a new tab without giving the new page access to the portal.
    a: (tagName, attribs) => ({
      tagName,
      attribs: { ...(attribs.href ? { href: attribs.href } : {}), target: '_blank', rel: 'noopener noreferrer' },
    }),
    // Only the two list kinds Quill knows.
    li: (tagName, attribs) => ({
      tagName,
      attribs: ['bullet', 'ordered'].includes(attribs['data-list']) ? { 'data-list': attribs['data-list'] } : {},
    }),
    b: 'strong',
    i: 'em',
  },
};

/** The visible text of formatted text: no tags, no entities, whitespace collapsed. */
export const visibleTextOf = (html: string | undefined | null): string =>
  sanitizeHtml(html ?? '', { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Cleans formatted text before it is stored: keeps only the allowed formatting, drops scripts, styles, event
 * handlers and every other tag or attribute, and refuses links that are not http, https or mailto. Text without
 * visible content (for example the editor's empty `<p><br></p>`) becomes `undefined`.
 */
export const cleanFormattedText = (html: string | undefined | null): string | undefined => {
  if (html === undefined || html === null) {
    return undefined;
  }
  const cleaned = sanitizeHtml(html, FORMATTED_TEXT_OPTIONS).trim();
  return visibleTextOf(cleaned) ? cleaned : undefined;
};

/** Trims plain text; blank text becomes `undefined`. Plain text is shown as text, never as HTML. */
export const cleanPlainText = (text: string | undefined | null): string | undefined => {
  const trimmed = text?.trim();
  return trimmed ? trimmed : undefined;
};
