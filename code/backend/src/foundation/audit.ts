import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { RequestIdentity } from '@interviewlab/core';
import type { Database } from '../database/connection';
import { auditEvents } from '../database/schema';

const identities = new WeakMap<FastifyRequest, RequestIdentity>();

export function rememberIdentity(request: FastifyRequest, identity: RequestIdentity) {
  identities.set(request, identity);
}

export async function writeAuditEvent(
  database: Database,
  input: {
    ownerId: string;
    action: string;
    resourceId?: string;
    request: Pick<FastifyRequest, 'id' | 'ip' | 'headers'>;
    outcome: 'succeeded' | 'failed';
  },
) {
  await database.db.insert(auditEvents).values({
    id: randomUUID(),
    owner_id: input.ownerId,
    action: input.action,
    resource_id: input.resourceId ?? '-',
    request_id: input.request.id,
    outcome: input.outcome,
    ip_address: input.request.ip?.slice(0, 64),
    user_agent: input.request.headers['user-agent']?.slice(0, 512),
  });
}

export function installAuditHook(app: FastifyInstance, database: Database) {
  const record = async (request: FastifyRequest, status: number, deleted: boolean) => {
    const identity = identities.get(request);
    const route = request.routeOptions.url?.replace(/^\/api\/v1/, '') ?? '';
    const isAuth = route.startsWith('/auth/');
    const denied = status === 401 || status === 403 || (status === 404 && Boolean(identity));
    if (!denied && !deleted) return;
    if (!isAuth && !deleted && !identity) return;
    const authAction = route === '/auth/sign-in/email'
      ? 'auth.sign_in'
      : route === '/auth/sign-up/email'
        ? 'auth.sign_up'
        : route === '/auth/sign-out'
          ? 'auth.sign_out'
          : 'auth.session_rejected';
    const action = isAuth ? authAction : deleted ? 'resource.delete' : 'access.denied';
    const params = request.params as Record<string, unknown>;
    const resourceId = [params.id, params.turn_id, params.task_id]
      .find((value): value is string => typeof value === 'string' && value.length <= 128) ?? '-';
    try {
      await writeAuditEvent(database, {
        ownerId: identity?.owner_id ?? 'anonymous',
        action,
        resourceId,
        request,
        outcome: status >= 200 && status < 300 ? 'succeeded' : 'failed',
      });
    } catch {
      request.log.error({ error_type: 'AuditWriteError' }, 'Security audit write failed');
    }
  };
  app.addHook('onResponse', async (request) => {
    if (request.method === 'DELETE' && (request.raw.statusCode ?? 200) < 300)
      await record(request, request.raw.statusCode ?? 200, true);
  });
  return (request: FastifyRequest, error: Error & { statusCode?: number }) =>
    record(request, error.statusCode ?? 500, false);
}
