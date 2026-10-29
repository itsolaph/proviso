/**
 * Minimal, dependency-free reader for Confluence storage format (XHTML).
 * Produces a flat list of blocks (headings, paragraphs, list items, tables) and a plain-text rendering.
 * It is deliberately tolerant: unknown tags are ignored, macro parameters are dropped, macro bodies are kept.
 */

export type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'listItem'; text: string }
  | { type: 'table'; rows: string[][]; headerRow: boolean };

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  ge: '≥',
  le: '≤',
  rarr: '→',
  middot: '·',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[body.toLowerCase()] ?? m;
  });
}

interface Token {
  kind: 'open' | 'close' | 'self' | 'text';
  name?: string;
  text?: string;
}

const TAG_RE = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<(\/)?([a-zA-Z][\w:.-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/)?>/g;

function tokenize(xml: string): Token[] {
  const out: Token[] = [];
  let last = 0;
  TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TAG_RE.exec(xml))) {
    if (m.index > last) out.push({ kind: 'text', text: decodeEntities(xml.slice(last, m.index)) });
    last = TAG_RE.lastIndex;
    if (m[1] !== undefined) {
      out.push({ kind: 'text', text: m[1] });
      continue;
    }
    if (!m[3]) continue; // comment
    const name = m[3].toLowerCase();
    if (m[2]) out.push({ kind: 'close', name });
    else if (m[5] || VOID_TAGS.has(name)) out.push({ kind: 'self', name });
    else out.push({ kind: 'open', name });
  }
  if (last < xml.length) out.push({ kind: 'text', text: decodeEntities(xml.slice(last)) });
  return out;
}

const VOID_TAGS = new Set(['br', 'hr', 'img', 'col', 'input', 'meta', 'link']);
/** Elements whose text content must not be shown (macro parameters, placeholders, link targets). */
const SKIP_TEXT = new Set(['ac:parameter', 'ac:placeholder', 'ri:attachment', 'ri:page', 'ri:user', 'ri:url', 'ac:emoticon']);
const HEADINGS: Record<string, number> = { h1: 1, h2: 2, h3: 3, h4: 4, h5: 5, h6: 6 };
const BLOCK_TAGS = new Set(['p', 'div', 'blockquote', 'pre', 'ac:task-body', 'ac:layout-cell']);

const collapse = (s: string) => s.replace(/[\s ]+/g, ' ').trim();

/** Parse storage-format XHTML into blocks. */
export function parseStorage(xml: string): Block[] {
  const tokens = tokenize(xml ?? '');
  const blocks: Block[] = [];
  let buf = '';
  let skipDepth = 0;
  let heading: number | null = null;
  let listDepth = 0;
  // Table state (tables may nest; we only keep the outermost structure but flatten inner text into cells).
  let tableDepth = 0;
  let rows: string[][] = [];
  let row: string[] | null = null;
  let cell: string | null = null;
  let sawHeader = false;

  const flush = (asType: 'paragraph' | 'listItem' | 'heading') => {
    const text = collapse(buf);
    buf = '';
    if (!text) return;
    if (asType === 'heading' && heading) blocks.push({ type: 'heading', level: heading, text });
    else if (asType === 'listItem') blocks.push({ type: 'listItem', text });
    else blocks.push({ type: 'paragraph', text });
  };
  const append = (t: string) => {
    if (skipDepth > 0) return;
    if (tableDepth > 0 && cell !== null) cell += t;
    else if (tableDepth === 0) buf += t;
  };

  for (const tok of tokens) {
    if (tok.kind === 'text') {
      append(tok.text!);
      continue;
    }
    const name = tok.name!;
    if (SKIP_TEXT.has(name)) {
      if (tok.kind === 'open') skipDepth++;
      else if (tok.kind === 'close') skipDepth = Math.max(0, skipDepth - 1);
      continue;
    }
    if (tok.kind === 'self') {
      if (name === 'br') append('\n');
      continue;
    }
    if (name === 'table') {
      if (tok.kind === 'open') {
        if (tableDepth === 0) {
          flush(listDepth > 0 ? 'listItem' : 'paragraph');
          rows = [];
          sawHeader = false;
        }
        tableDepth++;
      } else {
        tableDepth = Math.max(0, tableDepth - 1);
        if (tableDepth === 0) {
          if (row && row.length) rows.push(row);
          row = null;
          cell = null;
          const kept = rows.filter((r) => r.some((c) => c));
          if (kept.length) blocks.push({ type: 'table', rows: kept, headerRow: sawHeader });
        }
      }
      continue;
    }
    if (tableDepth > 0) {
      if (tableDepth === 1 && name === 'tr') {
        if (tok.kind === 'open') row = [];
        else if (row) {
          rows.push(row);
          row = null;
        }
      } else if (tableDepth === 1 && (name === 'td' || name === 'th')) {
        if (tok.kind === 'open') {
          cell = '';
          if (name === 'th' && rows.length === 0) sawHeader = true;
        } else if (cell !== null) {
          (row ??= []).push(collapse(cell));
          cell = null;
        }
      } else if (cell !== null && (BLOCK_TAGS.has(name) || name === 'li') && tok.kind === 'close') {
        cell += ' ';
      }
      continue;
    }
    if (name in HEADINGS) {
      if (tok.kind === 'open') {
        flush(listDepth > 0 ? 'listItem' : 'paragraph');
        heading = HEADINGS[name];
      } else {
        flush('heading');
        heading = null;
      }
      continue;
    }
    if (name === 'ul' || name === 'ol') {
      flush(listDepth > 0 ? 'listItem' : 'paragraph');
      listDepth += tok.kind === 'open' ? 1 : -1;
      if (listDepth < 0) listDepth = 0;
      continue;
    }
    if (name === 'li') {
      flush(listDepth > 0 ? 'listItem' : 'paragraph');
      continue;
    }
    if (BLOCK_TAGS.has(name)) {
      flush(listDepth > 0 ? 'listItem' : heading ? 'heading' : 'paragraph');
      continue;
    }
  }
  flush(listDepth > 0 ? 'listItem' : 'paragraph');
  return blocks;
}

/** Plain-text rendering used for quote verification and LLM prompts. */
export function blocksToText(blocks: Block[]): string {
  const lines: string[] = [];
  for (const b of blocks) {
    if (b.type === 'heading') lines.push(`${'#'.repeat(b.level)} ${b.text}`);
    else if (b.type === 'paragraph') lines.push(b.text);
    else if (b.type === 'listItem') lines.push(`- ${b.text}`);
    else for (const r of b.rows) lines.push(`| ${r.join(' | ')} |`);
  }
  return lines.join('\n');
}

export function storageToText(xml: string): string {
  return blocksToText(parseStorage(xml));
}

/** Escape text for inclusion in storage format. */
export function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
