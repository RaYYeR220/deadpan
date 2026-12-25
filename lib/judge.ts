import * as Sentry from '@sentry/node';
import { noul, TypeSafeClient } from '@typesafe-ai/sdk';
import type { Fault } from './faults.ts';
import type { SpanRow } from './sentry-read.ts';
import { isolatedRun } from './telemetry.ts';

const QUESTION = 'Does `diagnosis` describe the same underlying defect as `actual_fault`? A diagnosis that only names a downstream symptom, or a different defect, is not the same.';
let jev: TypeSafeClient | undefined;

/** Grades one diagnosis against the answer key and records it as a decision span in the detective's conversation. */
export function sameFault(fault: Fault, diagnosis: string, conversationId: string, client: Sentry.NodeClient): Promise<number> {
  const state = { actual_fault: fault.truth, diagnosis };
  return isolatedRun(conversationId, () => Sentry.startSpan(
    {
      op: 'gen_ai.decide', name: 'decide typesafe/jev', attributes: {
        'gen_ai.operation.name': 'decide', 'gen_ai.request.model': 'typesafe/jev', 'gen_ai.provider.name': 'typesafe', 'gen_ai.agent.name': 'Answer key',
        'gen_ai.input.messages': JSON.stringify([{ type: 'evaluation', state: JSON.stringify(state), questions: { same_fault: { type: 'boolean', instructions: QUESTION } } }]),
      },
    },
    async (span) => {
      jev ??= new TypeSafeClient();
      const res = await jev.systemOne({ state, questions: { same_fault: noul(QUESTION) } });
      const p = res.answers.same_fault.noul;
      span.setAttributes({
        'gen_ai.response.model': `typesafe/${res.model}`, 'gen_ai.usage.input_tokens': res.usage.input_tokens ?? 0, 'gen_ai.usage.output_tokens': res.usage.output_tokens ?? 0,
        'gen_ai.output.messages': JSON.stringify([{ type: 'evaluation', answers: { same_fault: { type: 'boolean', probability: p } } }]),
      });
      return p;
    },
  ), client);
}

/** The accused span is right when it is the guilty tool or model call, or a request inside it. */
export function rightSpan(fault: Fault, spanId: string, spans: SpanRow[]): boolean {
  const s = spans.find((x) => x.id === spanId);
  if (!s) return false;
  const hits = (x: SpanRow | undefined) => !!x && (fault.guilty === 'chat' ? x.op === 'gen_ai.chat' : x.name === `execute_tool ${fault.guilty}`);
  return hits(s) || hits(spans.find((x) => x.id === s.parent));
}
