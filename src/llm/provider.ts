/**
 * LLM provider abstraction. The core never talks to @forge/llm directly; it asks a provider for a single
 * forced tool call and validates the returned arguments against a strict schema. One retry, then give up.
 */

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the tool arguments. */
  parameters: Record<string, unknown>;
}

export interface ToolRequest {
  system: string;
  user: string;
  tool: ToolSpec;
  maxTokens: number;
}

export interface LlmProvider {
  readonly name: string;
  /** Returns the raw tool arguments (object) or raw text when the model ignored the tool. Throws on transport errors. */
  callTool(req: ToolRequest): Promise<unknown>;
}

export type StructuredResult<T> = { ok: true; value: T; attempts: number } | { ok: false; reason: string; attempts: number };

/** Extract the first JSON object from free text (models sometimes answer in prose with a JSON block). */
export function extractJsonObject(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  if (start < 0) return undefined;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(candidate.slice(start, i + 1));
        } catch {
          return undefined;
        }
      }
    }
  }
  return undefined;
}

export function coerceArgs(raw: unknown): unknown {
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return extractJsonObject(raw);
    }
  }
  return raw;
}

/**
 * Ask for a tool call and validate it. `validate` returns the typed value or an error string.
 * Transport errors and validation failures are retried once; the result never throws.
 */
export async function structuredCall<T>(
  provider: LlmProvider,
  req: ToolRequest,
  validate: (args: unknown) => T | string,
  retries = 1,
): Promise<StructuredResult<T>> {
  let lastReason = 'no attempt';
  let attempts = 0;
  for (let i = 0; i <= retries; i++) {
    attempts++;
    try {
      const raw = coerceArgs(await provider.callTool(i === 0 ? req : withRetryHint(req, lastReason)));
      if (raw === undefined || raw === null) {
        lastReason = 'model returned no tool call';
        continue;
      }
      const v = validate(raw);
      if (typeof v === 'string') {
        lastReason = `invalid output: ${v}`;
        continue;
      }
      return { ok: true, value: v, attempts };
    } catch (err) {
      lastReason = `llm error: ${errorMessage(err)}`;
    }
  }
  return { ok: false, reason: lastReason, attempts };
}

function withRetryHint(req: ToolRequest, reason: string): ToolRequest {
  return {
    ...req,
    user: `${req.user}\n\nYour previous answer was rejected (${reason.slice(0, 200)}). Call the ${req.tool.name} tool exactly once with arguments that match its schema.`,
  };
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

/** A provider that is never available; used when LLM features are switched off. */
export const disabledProvider: LlmProvider = {
  name: 'disabled',
  async callTool() {
    throw new Error('LLM disabled');
  },
};
