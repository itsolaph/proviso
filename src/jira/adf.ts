/**
 * Atlassian Document Format helpers (pure).
 */

interface AdfNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
}

const BLOCKS = new Set(['paragraph', 'heading', 'blockquote', 'codeBlock', 'listItem', 'tableRow', 'panel', 'rule', 'mediaSingle']);

/** Flatten ADF to plain text (paragraphs separated by new lines). Accepts strings (API v2 bodies) as-is. */
export function adfToText(doc: unknown, maxChars = 50_000): string {
  if (typeof doc === 'string') return doc.slice(0, maxChars);
  if (!doc || typeof doc !== 'object') return '';
  let out = '';
  const walk = (n: AdfNode) => {
    if (out.length > maxChars) return;
    if (n.type === 'text' && typeof n.text === 'string') out += n.text;
    else if (n.type === 'hardBreak') out += '\n';
    else if (n.type === 'mention') out += String(n.attrs?.text ?? '@user');
    else if (n.type === 'inlineCard' || n.type === 'blockCard' || n.type === 'embedCard') out += ` ${String(n.attrs?.url ?? '')} `;
    else if (n.type === 'emoji') out += String(n.attrs?.text ?? n.attrs?.shortName ?? '');
    else if (n.type === 'status' || n.type === 'date') out += String(n.attrs?.text ?? n.attrs?.timestamp ?? '');
    for (const c of n.content ?? []) walk(c);
    if (n.type && BLOCKS.has(n.type)) out += '\n';
    else if (n.type === 'tableCell' || n.type === 'tableHeader') out += ' | ';
  };
  walk(doc as AdfNode);
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, maxChars);
}

/** Collect URLs of smart links and text links in an ADF document. */
export function adfLinks(doc: unknown): string[] {
  const urls: string[] = [];
  const walk = (n: AdfNode) => {
    if (!n || typeof n !== 'object') return;
    const url = n.attrs?.url;
    if (typeof url === 'string' && /Card$/.test(n.type ?? '')) urls.push(url);
    for (const m of (n as { marks?: Array<{ type: string; attrs?: { href?: string } }> }).marks ?? []) {
      if (m.type === 'link' && typeof m.attrs?.href === 'string') urls.push(m.attrs.href);
    }
    for (const c of n.content ?? []) walk(c);
  };
  if (doc && typeof doc === 'object') walk(doc as AdfNode);
  return [...new Set(urls)];
}

export function adfParagraphs(...paragraphs: string[]) {
  return {
    type: 'doc',
    version: 1,
    content: paragraphs.map((p) => ({ type: 'paragraph', content: p ? [{ type: 'text', text: p }] : [] })),
  };
}
