import type { NodeClient } from '@sentry/node';
import { complete, type ChatMessage, type ToolDef } from './llm.ts';
import { oddities, type Shape } from './signals.ts';
import type { SpanRow } from './sentry-read.ts';
import { agentSpan, chatSpan, isolatedRun, toolSpan } from './telemetry.ts';

export const DETECTIVE_MODEL = process.env.DETECTIVE_MODEL ?? 'deepseek-v4-1-flash-1214';
export type Ruling = 'healthy' | 'fault' | 'unproven';
export type Verdict = { ruling: Ruling; fault: string; span_id: string; evidence: string; missing: string };
export type Investigation = {
  verdict: Verdict | null; failure?: string; pressed?: boolean; read: string[]; turns: number; inputTokens: number; outputTokens: number; ms: number; traceId: string; conversationId: string;
};
/** The same budget for every version, so a better score is not bought with tokens. */
const MAX_TOKENS = 4000;
const MAX_TURNS = 12;
export type Version = { name: string; system: string; brief?: (spans: SpanRow[], healthy: Shape[]) => string; condensed?: boolean };

const TOOLS: ToolDef[] = [
  { type: 'function', function: { name: 'list_spans', description: 'List every span in the trace: id, parent, name, status, duration, tokens. No contents.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'read_spans', description: 'Read all recorded attributes of up to 8 spans.', parameters: { type: 'object', properties: { span_ids: { type: 'array', items: { type: 'string' }, maxItems: 8 } }, required: ['span_ids'] } } },
  {
    type: 'function', function: {
      name: 'report', description: 'File the verdict and finish.', parameters: {
        type: 'object', required: ['ruling', 'fault', 'span_id', 'evidence', 'missing'], properties: {
          ruling: { type: 'string', enum: ['healthy', 'fault', 'unproven'], description: 'unproven: something may be wrong, but the value that would settle it was never recorded.' },
          fault: { type: 'string', description: 'What went wrong, one sentence. Empty unless the ruling is fault.' },
          span_id: { type: 'string', description: 'The span where it started, or the span that lacks the value.' }, evidence: { type: 'string', description: 'The recorded value that proves it. Empty unless the ruling is fault.' },
          missing: { type: 'string', description: 'The one value that should have been recorded. Empty unless the ruling is unproven.' },
        },
      },
    },
  },
];

const V1: Version = {
  name: 'v1', 
  system: `You review runs of an AI agent from their traces. You are given one trace. The run may be healthy or it may contain a fault. Many runs are healthy.
Look at the trace with the tools, then call report exactly once.`,
};

/**
 * v2 keeps the model and the tools. It changes four things: a procedure that follows each value along the
 * wire, a list of counts that differ from healthy runs, model calls shown without the
 * history they repeat, and attributes that similar spans have but this one lacks.
 * It names no fault, no tool and no field.
 */
const V2: Version = {
  name: 'v2', condensed: true,
  brief: (spans, healthy) => {
    const odd = oddities(spans, healthy);
    return `Compared with healthy runs of this agent:\n${odd.length ? odd.map((o) => `- ${o}`).join('\n') : '- counts and models look normal, which proves nothing about the values'}`;
  },
  system: `You review runs of an AI agent from their traces. You are given one trace. The run may be healthy or it may contain a fault. Many runs are healthy.
A status of ok only means that nothing crashed. Judge the values, not the statuses.
Procedure:
1. List the spans, then read every tool span together with the request and cache spans under it, and the first and last model calls.
2. Follow each value from the user's request to the tool arguments, to the request sent, to the raw response, to the tool result, to what the user was told. A value that changes, vanishes or appears between two neighbours is a fault. So is a repeated request, and so is a write that a later read does not show, and so is an attribute that similar spans have and this one lacks.
3. Explain every difference from healthy runs that you were given. If a span explains it, that is the fault, even when the user got the right answer.
4. Report the earliest span where it goes wrong and quote the recorded value that proves it. If everything recorded agrees, report healthy. If a step cannot be checked because a value was never recorded, do not guess and do not keep searching: healthy if nothing else looks wrong, unproven if something does.
Then call report exactly once.`,
};
export const VERSIONS: Record<string, Version> = { v1: V1, v2: V2 };

const line = (s: SpanRow) =>
  `${s.id} parent=${s.parent ?? '-'} ${s.name} status=${s.status} ${s.ms}ms${s.attributes['gen_ai.usage.input_tokens'] ? ` in=${s.attributes['gen_ai.usage.input_tokens']} out=${s.attributes['gen_ai.usage.output_tokens']}` : ''}`;
const condense = (s: SpanRow): Record<string, string | number | boolean> => {
  const { 'gen_ai.system_instructions': _system, 'gen_ai.input.messages': input, ...rest } = s.attributes;
  if (s.op !== 'gen_ai.chat' || !input) return rest;
  const messages = JSON.parse(String(input)) as { role: string; parts: unknown[] }[];
  const show = messages.map((m, i) => { const t = JSON.stringify(m.parts); return `${i + 1}. ${m.role} (${t.length} characters): ${t.slice(0, 220)}`; });
  return { ...rest, 'prompt, shortened': show.join('\n') };
};
/** A missing attribute is invisible in a list of attributes, so name it when the same kind of span has it elsewhere. */
export const absent = (s: SpanRow, spans: SpanRow[]) =>
  [...new Set(spans.filter((x) => x.op === s.op && x.name === s.name).flatMap((x) => Object.keys(x.attributes)))].filter((k) => !(k in s.attributes));
const full = (s: SpanRow, condensed = false, spans: SpanRow[] = []) => ({
  id: s.id, name: s.name, status: s.status, ...(condensed && absent(s, spans).length ? { 'recorded on similar spans but not here': absent(s, spans).join(', ') } : {}), ...Object.fromEntries(Object.entries(condensed ? condense(s) : s.attributes).map(([k, v]) => [k, typeof v === 'string' && v.length > 3000 ? `${v.slice(0, 3000)} [cut, ${v.length} characters]` : v])),
});

export async function investigate(spans: SpanRow[], version: Version, healthy: Shape[], client: NodeClient, onStep?: (s: { tool: string; detail: string }) => void): Promise<Investigation> {
  const conversationId = `deadpan-${crypto.randomUUID()}`;
  const agent = `Deadpan ${version.name}`;
  const started = Date.now();
  const out: Investigation = { verdict: null, read: [], turns: 0, inputTokens: 0, outputTokens: 0, ms: 0, traceId: '', conversationId };
  await isolatedRun(conversationId, () => agentSpan(agent, async (root) => {
    out.traceId = root.spanContext().traceId;
    const messages: ChatMessage[] = [
      { role: 'system', content: version.system },
      { role: 'user', content: `Review this trace.${version.brief ? `\n\n${version.brief(spans, healthy)}` : ''}` },
    ];
    let pressed = false;
    while (out.turns < MAX_TURNS && !out.verdict) {
      out.turns++;
      const reply = await chatSpan(agent, DETECTIVE_MODEL, messages, TOOLS, () => complete({ model: DETECTIVE_MODEL, messages, tools: TOOLS, maxTokens: MAX_TOKENS, effort: 'low', timeoutMs: 90000, force: pressed ? 'report' : undefined }));
      out.inputTokens += reply.inputTokens;
      out.outputTokens += reply.outputTokens;
      messages.push({ role: 'assistant', content: reply.content, ...(reply.toolCalls.length ? { tool_calls: reply.toolCalls } : {}) });
      if (!reply.toolCalls.length) {
        if (reply.finishReason === 'length') {
          if (pressed) { out.failure = 'ran out of output tokens'; break; }
          // It is re-checking what it has already read. Stop the search and take the verdict.
          pressed = out.pressed = true;
          messages.pop();
          messages.push({ role: 'user', content: 'Stop checking. Call report now with what you have already established. A difference you cannot point to in a recorded value is not a fault.' });
          continue;
        }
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
            return ids.map((id) => { const s = spans.find((x) => x.id === id); return s ? full(s, version.condensed, spans) : { id, error: 'no such span' }; });
          }
          if (call.function.name === 'report') {
            const ruling: Ruling = ['healthy', 'fault', 'unproven'].includes(args.ruling) ? args.ruling : 'unproven';
            out.verdict = { ruling, missing: String(args.missing ?? ''), fault: String(args.fault ?? ''), span_id: String(args.span_id ?? ''), evidence: String(args.evidence ?? '') };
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
      'gen_ai.output.messages': JSON.stringify([{ role: 'assistant', parts: [{ type: 'text', content: out.verdict ? out.verdict.ruling === 'fault' ? out.verdict.fault : out.verdict.ruling === 'unproven' ? `Unproven. Not recorded: ${out.verdict.missing}` : 'Healthy.' : `No verdict: ${out.failure}` }] }]),
    });
  }), client);
  out.ms = Date.now() - started;
  return out;
}
