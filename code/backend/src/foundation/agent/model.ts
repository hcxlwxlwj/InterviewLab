/** LangChain 模型传输：统一 JSON 与 SSE 调用，保留超时、取消和输出大小限制。 */
import { ChatOpenAI, type ChatOpenAICallOptions } from '@langchain/openai';
import { SystemMessage, HumanMessage } from '@langchain/core/messages';
import type { BackendConfig } from '../config';
import { ServiceError } from '../errors';

/** Keep permanent provider/configuration failures out of automatic recovery. */
export function modelFailure(error: unknown, signal?: AbortSignal): ServiceError {
  if (signal?.aborted) return new ServiceError('task_cancelled', 409, '模型调用已取消');
  if (error instanceof ServiceError) return error;
  const status = Number(
    (error as { status?: number; statusCode?: number } | null)?.status ??
      (error as { statusCode?: number } | null)?.statusCode,
  );
  if (status === 401 || status === 403)
    return new ServiceError('provider_authentication', 503, '模型凭证或访问权限不可用');
  if (status >= 400 && status < 500 && ![408, 409, 429].includes(status))
    return new ServiceError('provider_configuration', 503, '模型或请求配置不可用');
  return new ServiceError('provider_error', 502, '模型服务暂时不可用', true);
}

export function recoverableModelFailure(error: unknown) {
  return (
    error instanceof ServiceError &&
    (error.code === 'invalid_model_output' ||
      (error.retryable && ['provider_error', 'provider_timeout'].includes(error.code)))
  );
}

/** LangChain transport with the existing bounded JSON/SSE contract at its boundary.
 * This lets historical validators and report schemas remain unchanged. No SDK retries. */
export function langChainFetch(config: BackendConfig, fetcher: typeof fetch = fetch): typeof fetch {
  return async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const signal = init?.signal ?? undefined;
    if (signal?.aborted) throw modelFailure(undefined, signal);
    if (!config.LLM_API_KEY || !config.LLM_BASE_URL || !body.model)
      throw new ServiceError('capability_unavailable', 501, '模型未配置');
    const model = new ChatOpenAI({
      apiKey: config.LLM_API_KEY || 'unconfigured',
      model: body.model,
      configuration: {
        baseURL: config.LLM_BASE_URL,
        fetch: (url, options) => fetcher(url, { ...options, redirect: 'error' }),
      },
      maxRetries: 0,
      timeout: config.LLM_TIMEOUT_MS,
      useResponsesApi: false,
      temperature: body.temperature,
      maxTokens: body.max_tokens,
      modelKwargs: body.thinking ? { thinking: body.thinking } : {},
      streamUsage: true,
    });
    const messages = (body.messages as { role: string; content: string }[]).map((m) =>
      m.role === 'system' ? new SystemMessage(m.content) : new HumanMessage(m.content),
    );
    const options: ChatOpenAICallOptions = { signal, response_format: body.response_format };
    const encoder = new TextEncoder();
    const usage = (u: { input_tokens?: number; output_tokens?: number } | undefined) =>
      u
        ? { prompt_tokens: u.input_tokens ?? 0, completion_tokens: u.output_tokens ?? 0 }
        : undefined;
    try {
      if (!body.stream) {
        const response = await model.invoke(messages, options);
        const content = typeof response.content === 'string' ? response.content : '';
        if (content.length > 65536) throw new Error('Oversized model output');
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: { content },
                finish_reason: response.response_metadata.finish_reason ?? null,
              },
            ],
            usage: usage(response.usage_metadata),
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      }
      const chunks = await model.stream(messages, options);
      const iterator = chunks[Symbol.asyncIterator]();
      let size = 0;
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const part = await iterator.next();
            if (part.done) {
              controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              controller.close();
              return;
            }
            const value = part.value;
            const text = typeof value.content === 'string' ? value.content : '';
            size += text.length;
            if (size > 65536) throw new Error('Oversized model output');
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: value.response_metadata.finish_reason ?? null }], usage: usage(value.usage_metadata) })}\n\n`,
              ),
            );
          } catch (error) {
            await iterator.return?.();
            controller.error(modelFailure(error, signal));
          }
        },
        async cancel() {
          await iterator.return?.();
        },
      });
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    } catch (error) {
      throw modelFailure(error, signal);
    }
  };
}
