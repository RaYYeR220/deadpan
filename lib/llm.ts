export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type ChatMessage = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_calls?: ToolCall[]; tool_call_id?: string };
export type ToolDef = { type: 'function'; function: { name: string; description: string; parameters: object } };
export type Completion = {
  content: string; toolCalls: ToolCall[]; finishReason: string; model: string; id: string;
  inputTokens: number; outputTokens: number; cachedTokens: number; reasoningTokens: number;
};

const ENDPOINT = process.env.LLM_BASE_URL ?? 'https://api.venice.ai/api/v1';

export async function complete(opts: { model: string; messages: ChatMessage[]; tools?: ToolDef[]; maxTokens: number; effort?: 'low' | 'medium'; timeoutMs?: number; force?: string; retries?: number }): Promise<Completion> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${ENDPOINT}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(opts.timeoutMs ?? 60000),
      headers: { authorization: `Bearer ${process.env.VENICE_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: opts.model, messages: opts.messages, tools: opts.tools, max_tokens: opts.maxTokens, temperature: 0,
        ...(opts.force ? { tool_choice: { type: 'function', function: { name: opts.force } } } : {}),
        ...(opts.effort ? { reasoning_effort: opts.effort } : {}),
        venice_parameters: { include_venice_system_prompt: false },
      }),
    });
    if (res.status === 429 && attempt < (opts.retries ?? 6)) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1) + Math.random() * 1500));
      continue;
    }
    if (!res.ok) throw new Error(`model endpoint answered ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const body = await res.json();
    const choice = body.choices[0];
    return {
      content: choice.message.content ?? '', toolCalls: choice.message.tool_calls ?? [], finishReason: choice.finish_reason, model: body.model, id: body.id,
      inputTokens: body.usage.prompt_tokens, outputTokens: body.usage.completion_tokens,
      cachedTokens: body.usage.prompt_tokens_details?.cached_tokens ?? 0,
      reasoningTokens: body.usage.completion_tokens_details?.reasoning_tokens ?? 0,
    };
  }
}
