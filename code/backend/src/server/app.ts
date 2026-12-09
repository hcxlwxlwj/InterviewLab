import { settingsModule } from '../modules/accounts/settings';
import { materialsModule } from '../modules/resumes/routes';
import { createMaterialsService } from '../modules/resumes/service';
import { createClamAvScanner } from '../modules/resumes/pdf-scan';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import swagger from '@fastify/swagger';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { CapabilityView } from '@interviewlab/core';
import { loadConfig, type BackendConfig } from '../foundation/config';
import { installErrorHandler, unavailable } from '../foundation/errors';
import { installAuditHook } from '../foundation/audit';
import {
  requireIdentity,
  requireRole,
  requireSameOrigin,
  type IdentityProvider,
} from '../foundation/auth';
import { createAuthService } from '../modules/accounts/auth-service';
import { registerAuthRoutes } from '../modules/accounts/auth-routes';
import { createDatabase, type Database } from '../database/connection';
import { errorSchema, taskViewSchema } from '../foundation/schemas';
import { createTaskService } from '../tasks/service';
import { publicCatalogRepository } from '../modules/jobs/repository';
import { createJobsService } from '../modules/jobs/service';
import { jobsModule } from '../modules/jobs/routes';
import { validateModules, type BackendModule } from '../modules/contracts';
import { createInterviewRuntime, type InterviewRuntimeOptions } from '../modules/interview-runtime';
import { interviewsModule } from '../modules/interviews/routes';
import { reportsModule } from '../modules/reports/routes';

export interface ApplicationOptions {
  config?: BackendConfig;
  database?: Database;
  identity?: IdentityProvider;
  modules?: BackendModule[];
  logger?: boolean;
  interview?: InterviewRuntimeOptions;
}
export async function buildApp(options: ApplicationOptions = {}) {
  const config = options.config ?? loadConfig();
  const database = options.database ?? (config.DATABASE_URL ? createDatabase(config) : undefined);
  const auth = config.AUTH_ENABLED && database ? createAuthService(database, config) : undefined;
  const identity = options.identity ?? auth;
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: config.LOG_LEVEL,
            redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers.set-cookie'],
            serializers: {
              req: (request) => ({ method: request.method, path: request.url?.split('?')[0] }),
            },
          },
    bodyLimit: config.BODY_LIMIT_BYTES,
    requestTimeout: 30000,
    genReqId: () => randomUUID(),
    // Do not trust arbitrary client request IDs or forwarded headers.
    trustProxy: false,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(websocket, { options: { maxPayload: 16384 } });
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('X-InterviewLab-Mode', 'backend-foundation');
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    reply.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    if (config.PUBLIC_ORIGIN.startsWith('https://'))
      reply.header('Strict-Transport-Security', 'max-age=31536000');
  });
  app.addHook('onSend', async (request, reply) => {
    reply.header('X-Request-Id', request.id);
  });
  const auditError = database ? installAuditHook(app, database) : undefined;
  installErrorHandler(app, auditError);
  if (database && !options.database) app.addHook('onClose', () => database.close());

  try {
    const interview = database
      ? createInterviewRuntime(database, config, options.interview)
      : undefined;
    if (interview) app.addHook('onClose', () => interview.close());
    await app.register(swagger, {
      openapi: {
        openapi: '3.0.3',
        info: {
          title: 'InterviewLab Backend',
          version: '0.3.0',
          description:
            'Implemented foundation routes only. Synthetic prototype routes are separate.',
        },
      },
      transform: jsonSchemaTransform,
    });
    const materials = interview?.materials ?? (database ? createMaterialsService(database) : undefined);
    const modules = [
      ...[settingsModule(database, materials), materialsModule(materials, {
        timeoutMs: config.PDF_PARSE_TIMEOUT_MS,
        scan: config.PDF_SCAN_REQUIRED
          ? createClamAvScanner(config.CLAMAV_HOST, config.CLAMAV_PORT)
          : undefined,
      })].filter(
        module => !options.modules?.some(custom => custom.name === module.name),
      ),
      jobsModule(createJobsService(publicCatalogRepository), database),
      ...(interview?.modules ?? [interviewsModule(undefined, { config }), reportsModule()]),
      ...(options.modules ?? []),
    ];
    validateModules(modules);
    await app.register(
      async (instance) => {
        const api = instance.withTypeProvider<ZodTypeProvider>();
        // Every real browser write, including module routes and login/logout, has one origin policy.
        instance.addHook('onRequest', async (request) => {
          if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method))
            requireSameOrigin(request, config.PUBLIC_ORIGIN);
        });
        instance.addHook('onRoute', (route) => {
          const methods = Array.isArray(route.method) ? route.method : [route.method];
          if (methods.some((method) => !['GET', 'HEAD', 'OPTIONS'].includes(method))) {
            route.schema = {
              ...route.schema,
              response: {
                ...(route.schema?.response as Record<string, unknown> | undefined),
                403: errorSchema,
              },
            };
          }
        });
        const readiness = () =>
          database?.ready(config.WORKER_STALE_MS, config.AUTH_ENABLED) ??
          Promise.resolve({ database: false, worker: false });
        api.get(
          '/health',
          {
            schema: {
              tags: ['runtime'],
              response: { 200: z.object({ status: z.literal('ok') }) },
            },
          },
          async () => ({ status: 'ok' as const }),
        );
        const readinessSchema = z.object({
          status: z.enum(['ready', 'not_ready']),
          database: z.boolean(),
          worker: z.boolean(),
        });
        api.get(
          '/health/ready',
          {
            schema: {
              tags: ['runtime'],
              response: { 200: readinessSchema, 503: readinessSchema },
            },
          },
          async (_request, reply) => {
            const result = await readiness();
            const ready = result.database && result.worker;
            return reply
              .code(ready ? 200 : 503)
              .send({ status: ready ? 'ready' : 'not_ready', ...result });
          },
        );
        const capabilitySchema = z.object({
          database: z.boolean(),
          worker: z.boolean(),
          authentication: z.boolean(),
          llm: z.boolean(),
          private_storage: z.boolean(),
        }) satisfies z.ZodType<CapabilityView>;
        api.get(
          '/capabilities',
          { schema: { tags: ['runtime'], response: { 200: capabilitySchema } } },
          async () => {
            const dependencies = await readiness();
            return {
              ...dependencies,
              authentication: Boolean(identity) && (!auth || dependencies.database),
              llm: Boolean(interview?.agent.available),
              private_storage: false,
            };
          },
        );
        await registerAuthRoutes(instance, auth);
        api.get(
          '/tasks/:id',
          {
            schema: {
              tags: ['tasks'],
              params: z.object({ id: z.string().uuid() }),
              response: {
                200: taskViewSchema,
                400: errorSchema,
                401: errorSchema,
                404: errorSchema,
                501: errorSchema,
              },
            },
          },
          async (request) => {
            const principal = await requireIdentity(request, identity);
            if (!database) throw unavailable('Database');
            return createTaskService(database).get(principal, request.params.id);
          },
        );
        // The API factory registers only supplied module implementations.
        for (const module of modules) {
          await instance.register(async (scope) =>
            module.register(scope, {
              requireIdentity: (request) => requireIdentity(request, identity),
              requireRole,
            }),
          );
        }
        if (config.NODE_ENV === 'development') {
          api.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());
        }
      },
      { prefix: '/api/v1' },
    );
    await app.ready();
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
