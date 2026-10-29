/**
 * Deterministic signal matcher, used when no LLM is available (or as a hint to the LLM).
 *
 * Grammar of a signal:
 *   signal := term (" " term)*
 *   term   := alt ("|" alt)*
 *   alt    := word ("_" word)* ["*"]      "_" joins words into a phrase; trailing "*" means prefix match
 * All terms must appear within WINDOW tokens of each other, in any order.
 * An occurrence is ignored when a negation word ("not", "never", "without", "remove", "redact", ...)
 * precedes it closely, so "stop logging card numbers" does not trip "log* card".
 */
import { canonicalText } from '../rules/schema';

export const WINDOW = 12;
const NEGATION_LOOKBEHIND = 4;
const NEGATION_LOOKAHEAD = 2;
const NEGATORS = [
  /^not$/, /^no$/, /^never$/, /^don$/, /^dont$/, /^doesn$/, /^didn$/, /^won$/, /^without$/, /^avoid/,
  /^stop/, /^remov/, /^redact/, /^mask/, /^strip/, /^prevent/, /^forbid/, /^scrub/,
];

interface Alt {
  words: string[];
  prefix: boolean;
}

export interface SignalHit {
  signal: string;
  snippet: string;
}

export function tokenizeText(text: string): string[] {
  return canonicalText(text).split(/[^a-z0-9>=<]+/).filter(Boolean);
}

export function parseSignal(signal: string): Alt[][] {
  return canonicalText(signal)
    .split(' ')
    .filter(Boolean)
    .map((term) =>
      term
        .split('|')
        .filter(Boolean)
        .map((alt) => {
          const prefix = alt.endsWith('*');
          const words = alt
            .replace(/\*$/, '')
            .split('_')
            .map((w) => w.replace(/[^a-z0-9>=<]/g, ''))
            .filter(Boolean);
          return { words, prefix };
        })
        .filter((a) => a.words.length > 0),
    )
    .filter((t) => t.length > 0);
}

function altMatchesAt(tokens: string[], i: number, alt: Alt): number {
  // returns the number of tokens consumed, or 0
  for (let k = 0; k < alt.words.length; k++) {
    const tok = tokens[i + k];
    if (tok === undefined) return 0;
    const w = alt.words[k];
    const last = k === alt.words.length - 1;
    if (last && alt.prefix ? !tok.startsWith(w) : tok !== w) return 0;
  }
  return alt.words.length;
}

function termPositions(tokens: string[], term: Alt[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < tokens.length; i++) {
    for (const alt of term) {
      const n = altMatchesAt(tokens, i, alt);
      if (n) {
        out.push([i, i + n - 1]);
        break;
      }
    }
  }
  return out;
}

function negated(tokens: string[], start: number, end: number): boolean {
  // Also look a little past the match: "log the card number redacted" is a mitigation, not a violation.
  for (let i = Math.max(0, start - NEGATION_LOOKBEHIND); i <= Math.min(tokens.length - 1, end + NEGATION_LOOKAHEAD); i++) {
    if (NEGATORS.some((re) => re.test(tokens[i]))) return true;
  }
  return false;
}

/** Find the first non-negated occurrence of the signal; returns a short snippet of the matching text. */
export function matchSignal(text: string, signal: string, tokens = tokenizeText(text)): SignalHit | null {
  const terms = parseSignal(signal);
  if (!terms.length) return null;
  const positions = terms.map((t) => termPositions(tokens, t));
  if (positions.some((p) => p.length === 0)) return null;
  // Anchor on each occurrence of the first term and look for the others inside the window.
  for (const [s0, e0] of positions[0]) {
    let start = s0;
    let end = e0;
    let ok = true;
    for (let t = 1; t < positions.length; t++) {
      // Pick the occurrence nearest to the anchor so the snippet (and negation check) stays tight.
      let near: [number, number] | undefined;
      for (const p of positions[t]) {
        if (Math.abs(p[0] - s0) > WINDOW || Math.abs(p[1] - e0) > WINDOW) continue;
        if (!near || Math.abs(p[0] - s0) < Math.abs(near[0] - s0)) near = p;
      }
      if (!near) {
        ok = false;
        break;
      }
      start = Math.min(start, near[0]);
      end = Math.max(end, near[1]);
    }
    if (!ok || negated(tokens, start, end)) continue;
    const from = Math.max(0, start - 3);
    const to = Math.min(tokens.length, end + 4);
    const snippet = `${from > 0 ? '…' : ''}${tokens.slice(from, to).join(' ')}${to < tokens.length ? '…' : ''}`;
    return { signal, snippet };
  }
  return null;
}

export function firstHit(text: string, signals: string[]): SignalHit | null {
  const tokens = tokenizeText(text);
  for (const s of signals) {
    const hit = matchSignal(text, s, tokens);
    if (hit) return hit;
  }
  return null;
}

/** Compliance evidence for "requires" phrases. Negation applies here too: "no feature flag" is not compliance. */
export function anyRequirementMet(text: string, requires: string[]): SignalHit | null {
  const tokens = tokenizeText(text);
  for (const r of requires) {
    const hit = matchSignal(text, r, tokens);
    if (hit) return hit;
  }
  return null;
}
