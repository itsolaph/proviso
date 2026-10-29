/**
 * Forge LLM adapter (@forge/llm). Thin by design: everything testable lives in provider.ts.
 */
import { chat } from '@forge/llm';
import type { LlmProvider, ToolRequest } from './provider';

export const DEFAULT_MODEL = 'claude-sonnet-4-6';

/** Models that reject `temperature` / `top_p` (per the Forge LLM models page). */
const NO_SAMPLING_PARAMS = /^(claude-sonnet-5|claude-opus-4-[78]|claude-opus-5)/;

export function forgeLlmProvider(model: string = DEFAULT_MODEL): LlmProvider {
  return {
    name: `forge-llm:${model}`,
    async callTool(req: ToolRequest): Promise<unknown> {
      const response = await chat({
        model,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
        tools: [{ type: 'function', function: req.tool }],
        tool_choice: { type: 'function', function: { name: req.tool.name } },
        max_completion_tokens: req.maxTokens,
        ...(NO_SAMPLING_PARAMS.test(model) ? {} : { temperature: 0 }),
      });
      const message = response.choices?.[0]?.message;
      const call = message?.tool_calls?.find((c) => c.function?.name === req.tool.name) ?? message?.tool_calls?.[0];
      if (call) return call.function.arguments;
      const content = message?.content;
      if (typeof content === 'string') return content;
      if (Array.isArray(content)) return content.map((p) => p.text).join('');
      return undefined;
    },
  };
}
