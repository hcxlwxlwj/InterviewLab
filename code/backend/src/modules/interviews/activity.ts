import type {
  InterviewActivity,
  InterviewActivityStage,
  RequestIdentity,
} from '@interviewlab/core';
import type { Database } from '../../database/connection';
import { ServiceError } from '../../foundation/errors';
import type { Executor, InterviewState } from './repository';

type Lease = {
  turn_id: string;
  generation_id: string;
  expires_at: string;
  stage?: InterviewActivityStage;
};

/** Presence contains no draft text and has no effect on answer revisions or model evidence. */
export async function recordInterviewActivity(
  database: Database,
  identity: RequestIdentity,
  id: string,
  activity: InterviewActivity,
) {
  await database.transaction(async (tx) => {
    const result = await tx.client.query<{
      status: string;
      generation_id: string | null;
      voice_activity: Record<string, Lease>;
      turn_id: string | null;
      answer_status: string | null;
    }>(
      `SELECT i.status,COALESCE(i.generation_id,t.generation_id) AS generation_id,i.voice_activity,t.id AS turn_id,t.answer_status
       FROM interviews i LEFT JOIN LATERAL (SELECT id,generation_id,answer_status FROM interview_turns WHERE interview_id=i.id ORDER BY main_question_index DESC,follow_up_index DESC LIMIT 1) t ON true
       WHERE i.id=$1 AND i.owner_id=$2 AND i.deleted_at IS NULL FOR UPDATE OF i`,
      [id, identity.owner_id],
    );
    const state = result.rows[0];
    if (!state) throw new ServiceError('not_found', 404, '面试不存在或不可访问');
    if (
      state.status !== 'in_progress' ||
      state.turn_id !== activity.turn_id ||
      state.generation_id !== activity.generation_id ||
      (['answering', 'question_speaking'].includes(activity.stage) &&
        state.answer_status !== 'waiting')
    )
      return;
    const leases = Object.fromEntries(
      Object.entries(state.voice_activity ?? {}).filter(
        ([, lease]) => Date.parse(lease.expires_at) > Date.now(),
      ),
    );
    // Keep presence bounded even if a client creates a new session identifier on each request.
    const key = `ui:${activity.session_id}`;
    if (!(key in leases) && Object.keys(leases).length >= 16) return;
    leases[key] = {
      turn_id: activity.turn_id,
      generation_id: activity.generation_id,
      stage: activity.stage,
      expires_at: new Date(Date.now() + 15000).toISOString(),
    };
    await tx.client.query('UPDATE interviews SET voice_activity=$2::jsonb WHERE id=$1', [
      id,
      JSON.stringify(leases),
    ]);
  });
}

export async function activeInterviewStage(
  db: Executor,
  state: InterviewState,
): Promise<InterviewActivityStage | undefined> {
  const last = state.view.turns.at(-1);
  if (last?.answer_status !== 'waiting') return undefined;
  const result = await db.query<{ voice_activity: Record<string, Lease> }>(
    'SELECT voice_activity FROM interviews WHERE id=$1',
    [state.view.id],
  );
  const stages = Object.values(result.rows[0]?.voice_activity ?? {})
    .filter(
      (lease) =>
        lease.turn_id === last?.id &&
        lease.generation_id === (state.view.generation_id ?? last?.generation_id) &&
        Date.parse(lease.expires_at) > Date.now(),
    )
    .map((lease) => lease.stage);
  if (stages.includes('answering')) return 'answering';
  if (stages.includes('question_speaking')) return 'question_speaking';
  return undefined;
}
