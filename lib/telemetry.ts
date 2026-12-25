import * as Sentry from '@sentry/node';
import type { ChatMessage, Completion, ToolDef } from './llm.ts';

/** Every run gets its own trace and its own conversation. Without this, parallel runs share one trace id. */
export function isolatedRun<T>(conversationId: string, fn: () => Promise<T>, client?: Sentry.NodeClient): Promise<T> {
  return Sentry.withIsolationScope(() =>
    Sentry.withScope((scope) => {
      if (client) scope.setClient(client);
      return Sentry.startNewTrace(() => {
        Sentry.setConversationId(conversationId);
        return fn();
      });
    }),
  );
}

/** The patient reports to the global client. The detective reports to its own project through this one. */
export function secondClient(dsn: string | undefined, environment: string): Sentry.NodeClient {
  const base = Sentry.getClient() as Sentry.NodeClient;
  const client = new Sentry.NodeClient({ ...base.getOptions(), dsn, environment });
  client.init();
  return client;
}

const parts = (m: ChatMessage) => {
  if (m.role === 'tool') return [{ type: 'tool_call_response', id: m.tool_call_id, result: m.content }];
  return [
    ...(m.content ? [{ type: 'text', content: m.content }] : []),
    ...(m.tool_calls ?? []).map((c) => ({ type: 'tool_call', id: c.id, name: c.function.name, arguments: c.function.arguments })),
  ];
};

export const agentSpan = <T>(agent: string, fn: (span: Sentry.Span) => Promise<T>) =>
  Sentry.startSpan(
    { op: 'gen_ai.invoke_agent', name: `invoke_agent ${agent}`, forceTransaction: true, attributes: { 'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': agent } },
    fn,
  );

export const chatSpan = (agent: string, model: string, messages: ChatMessage[], tools: ToolDef[] | undefined, call: () => Promise<Completion>) =>
  Sentry.startSpan(
    {
      op: 'gen_ai.chat', name: `chat ${model}`,
      attributes: {
        'gen_ai.operation.name': 'chat', 'gen_ai.request.model': model, 'gen_ai.provider.name': 'venice', 'gen_ai.agent.name': agent,
        'gen_ai.system_instructions': messages.find((m) => m.role === 'system')?.content ?? '',
        'gen_ai.input.messages': JSON.stringify(messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, parts: parts(m) }))),
        ...(tools ? { 'gen_ai.tool.definitions': JSON.stringify(tools.map((t) => ({ name: t.function.name, description: t.function.description }))) } : {}),
      },
    },
    async (span) => {
      const out = await call();
      span.setAttributes({
        'gen_ai.response.model': out.model, 'gen_ai.response.id': out.id, 'gen_ai.response.finish_reasons': JSON.stringify([out.finishReason]),
        'gen_ai.output.messages': JSON.stringify([{ role: 'assistant', parts: parts({ role: 'assistant', content: out.content, tool_calls: out.toolCalls }) }]),
        'gen_ai.usage.input_tokens': out.inputTokens, 'gen_ai.usage.output_tokens': out.outputTokens,
        'gen_ai.usage.cache_read.input_tokens': out.cachedTokens, 'gen_ai.usage.reasoning.output_tokens': out.reasoningTokens,
      });
      return out;
    },
  );

export const toolSpan = (agent: string, name: string, args: string, call: () => Promise<unknown>) =>
  Sentry.startSpan(
    { op: 'gen_ai.execute_tool', name: `execute_tool ${name}`, attributes: { 'gen_ai.operation.name': 'execute_tool', 'gen_ai.tool.name': name, 'gen_ai.agent.name': agent, 'gen_ai.tool.call.arguments': args } },
    async (span) => {
      let result: unknown;
      try {
        result = await call();
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        span.setStatus({ code: 2, message: 'internal_error' });
        span.setAttribute('error.type', e instanceof Error ? e.name : 'Error');
        Sentry.captureException(e);
        result = { error: message };
      }
      const text = JSON.stringify(result);
      span.setAttribute('gen_ai.tool.call.result', text);
      return text;
    },
  );

export type Wire<T> = { status: number; body: T };

/**
 * One request on the wire. `standard` keeps what HTTP instrumentation normally keeps: method, target, query, status.
 * `evidence` also keeps the raw request and response bodies, which is where the timezone and cache faults hide.
 */
export const httpSpan = <T>(evidence: boolean, method: string, target: string, sent: { query?: string; body?: unknown }, call: () => Promise<Wire<T>>) =>
  Sentry.startSpan(
    {
      op: 'http.client', name: `${method} ${target}`,
      attributes: {
        'http.request.method': method, ...(sent.query ? { 'http.query': sent.query } : {}),
        ...(evidence && sent.body ? { 'http.request.body': JSON.stringify(sent.body) } : {}),
      },
    },
    async (span) => {
      const { status, body } = await call();
      span.setAttribute('http.response.status_code', status);
      if (status >= 400) span.setStatus({ code: 2, message: status === 409 ? 'already_exists' : status === 404 ? 'not_found' : 'unavailable' });
      if (evidence) span.setAttribute('http.response.body', JSON.stringify(body).slice(0, 1800));
      return { status, body };
    },
  );

export const cacheSpan = (key: string, hit: boolean, attributes: Record<string, string | number> = {}) =>
  Sentry.startSpan({ op: 'cache.get', name: key, attributes: { 'cache.key': key, 'cache.hit': hit, ...attributes } }, () => undefined);
