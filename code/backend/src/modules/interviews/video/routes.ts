import type { FastifyInstance } from 'fastify';
import type { ModuleContext } from '../../contracts';
import { errorSchema } from '../../../foundation/schemas';
import { ServiceError } from '../../../foundation/errors';
import { z } from 'zod';
import { frameInputSchema, frameSchema, reportSchema } from './schemas';
import type { VideoAnalysisService } from './service';
export function registerVideoAnalysisRoutes(
  app: FastifyInstance,
  context: ModuleContext,
  service?: VideoAnalysisService,
) {
  const params = z.object({ id: z.uuid() });
  const errors = {
    400: errorSchema,
    401: errorSchema,
    403: errorSchema,
    404: errorSchema,
    409: errorSchema,
    413: errorSchema,
    501: errorSchema,
    503: errorSchema,
  };
  const ready = () => {
    if (!service) throw new ServiceError('capability_unavailable', 501, '视频分析数据库尚未接入');
    return service;
  };
  app.post<{ Params: { id: string }; Body: z.infer<typeof frameInputSchema> }>(
    '/interviews/:id/video-analysis/frames',
    {
      bodyLimit: 300000,
      schema: {
        tags: ['interviews'],
        params,
        headers: z.object({ 'idempotency-key': z.string().min(1).max(128) }).passthrough(),
        body: frameInputSchema,
        response: { 200: frameSchema, 202: frameSchema, ...errors },
      },
    },
    async (request, reply) => {
      const result = await ready().analyze(
        await context.requireIdentity(request),
        request.params.id,
        request.body,
        request.headers['idempotency-key'] as string,
      );
      return reply.code(result.status === 'pending' ? 202 : 200).send(result);
    },
  );
  app.get<{ Params: { id: string } }>(
    '/interviews/:id/video-analysis',
    {
      schema: { tags: ['interviews'], params, response: { 200: reportSchema, ...errors } },
    },
    async (request) => ready().read(await context.requireIdentity(request), request.params.id),
  );
}
