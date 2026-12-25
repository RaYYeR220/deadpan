import type { NodeClient } from '@sentry/node';
import { complete, type ChatMessage, type ToolDef } from './llm.ts';
import type { SpanRow } from './sentry-read.ts';
import { agentSpan, chatSpan, isolatedRun, toolSpan } from './telemetry.ts';

export const DETECTIVE_MODEL = process.env.DETECTIVE_MODEL ?? 'deepseek-v4-1-flash-1214';
export type Verdict = { healthy: boolean; fault: string; span_id: string; evidence: string };
export type Investigation = {
  verdict: Verdict | null; failure?: string; read: string[]; turns: number; inputTokens: number; outputTokens: number; ms: number; traceId: string; conversationId: string;
};
export type Version = { name: string; system: string; maxTurns: number; maxTokens: number; brief?: (spans: SpanRow[]) => string };

const TOOLS: ToolDef[] = [
  { type: 'function', function: { name: 'list_spans', description: 'List every span in the trace: id, parent, name, status, duration, tokens. No contents.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'read_spans', description: 'Read all recorded attributes of up to 8 spans.', parameters: { type: 'object', properties: { span_ids: { type: 'array', items: { type: 'string' }, maxItems: 8 } }, required: ['span_ids'] } } },
  {
    type: 'function', function: {
      name: 'report', description: 'File the verdict and finish.', parameters: {
        type: 'object', required: ['healthy', 'fault', 'span_id', 'evidence'], properties: {
          healthy: { type: 'boolean' }, fault: { type: 'string', description: 'What went wrong, one sentence. Empty when healthy.' },
          span_id: { type: 'string', description: 'The span where it started. Empty when healthy.' }, evidence: { type: 'string', description: 'The recorded value that proves it. Empty when healthy.' },
        },
      },
    },
  },
];

const V1: Version = {
  name: 'v1', maxTurns: 10, maxTokens: 3000,
  system: `You review runs of an AI agent from their traces. You are given one trace. The run may be healthy or it may contain a fault. Many runs are healthy.
Look at the trace with the tools, then call report exactly once.`,
};
export const VERSIONS: Record<string, Version> = { v1: V1 };

const line = (s: SpanRow) =>
  `${s.id} parent=${s.parent ?? '-'} ${s.name} status=${s.status} ${s.ms}ms${s.attributes['gen_ai.usage.input_tokens'] ? ` in=${s.attributes['gen_ai.usage.input_tokens']} out=${s.attributes['gen_ai.usage.output_tokens']}` : ''}`;
const full = (s: SpanRow) => ({
  id: s.id, name: s.name, status: s.status, ...Object.fromEntries(Object.entries(s.attributes).map(([k, v]) => [k, typeof v === 'string' && v.length > 3000 ? `${v.slice(0, 3000)} [cut, ${v.length} characters]` : v])),
});

export async function investigate(spans: SpanRow[], version: Version, client: NodeClient, onStep?: (s: { tool: string; detail: string }) => void): Promise<Investigation> {
  const conversationId = `deadpan-${crypto.randomUUID()}`;
  const agent = `Deadpan ${version.name}`;
  const started = Date.now();
  const out: Investigation = { verdict: null, read: [], turns: 0, inputTokens: 0, outputTokens: 0, ms: 0, traceId: '', conversationId };
  await isolatedRun(conversationId, () => agentSpan(agent, async (root) => {
    out.traceId = root.spanContext().traceId;
    const messages: ChatMessage[] = [
      { role: 'system', content: version.system },
      { role: 'user', content: `Review this trace.${version.brief ? `\n\n${version.brief(spans)}` : ''}` },
    ];
    while (out.turns < version.maxTurns && !out.verdict) {
      out.turns++;
      const reply = await chatSpan(agent, DETECTIVE_MODEL, messages, TOOLS, () => complete({ model: DETECTIVE_MODEL, messages, tools: TOOLS, maxTokens: version.maxTokens, effort: 'low' }));
      out.inputTokens += reply.inputTokens;
      out.outputTokens += reply.outputTokens;
      messages.push({ role: 'assistant', content: reply.content, ...(reply.toolCalls.length ? { tool_calls: reply.toolCalls } : {}) });
      if (!reply.toolCalls.length) {
        if (reply.finishReason === 'length') { out.failure = 'ran out of output tokens'; break; }
        messages.push({ role: 'user', content: 'Call report to file your verdict.' });
        continue;
      }
      for (const call of reply.toolCalls) {
        const result = await toolSpan(agent, call.function.name, call.function.arguments, async () => {
          const args = JSON.parse(call.function.arguments || '{}');
          onStep?.({ tool: call.function.name, detail: call.function.arguments });
          if (call.function.name === 'list_spans') return spans.map(line).join('\n');
          if (call.function.name === 'read_spans') {
            const ids: string[] = (args.span_ids ?? []).slice(0, 8);
            out.read.push(...ids);
            return ids.map((id) => { const s = spans.find((x) => x.id === id); return s ? full(s) : { id, error: 'no such span' }; });
          }
          if (call.function.name === 'report') {
            out.verdict = { healthy: args.healthy === true, fault: String(args.fault ?? ''), span_id: String(args.span_id ?? ''), evidence: String(args.evidence ?? '') };
            return { filed: true };
          }
          throw new Error(`unknown tool ${call.function.name}`);
        });
        messages.push({ role: 'tool', tool_call_id: call.id, content: result });
      }
    }
    if (!out.verdict) out.failure ??= 'never filed a verdict';
    root.setAttributes({
      'gen_ai.input.messages': JSON.stringify([{ role: 'user', parts: [{ type: 'text', content: messages[1].content }] }]),
      'gen_ai.output.messages': JSON.stringify([{ role: 'assistant', parts: [{ type: 'text', content: out.verdict ? (out.verdict.healthy ? 'Healthy.' : out.verdict.fault) : `No verdict: ${out.failure}` }] }]),
    });
  }), client);
  out.ms = Date.now() - started;
  return out;
}
