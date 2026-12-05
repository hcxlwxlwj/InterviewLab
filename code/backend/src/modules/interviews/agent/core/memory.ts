/** 面试工作记忆：校验原文证据，合并观察、候选人陈述和已问意图；持久化由业务服务负责。 */
import type {
  InterviewMemory,
  InterviewMemoryDelta,
  InterviewSnapshot,
  InterviewTurn,
} from '@interviewlab/core';
import { evidenceMatches } from '@interviewlab/core';
import { ServiceError } from '../../../../foundation/errors';
export function initialMemory(): InterviewMemory {
  return { version: 0, focus: null, observations: [], claims: [], asked_intents: [] };
}
export function reconcileMemory(
  memory: InterviewMemory | null,
  turns: InterviewTurn[],
): InterviewMemory | null {
  if (!memory) return null;
  const last = turns.at(-1);
  const correction =
    /更正|纠正|刚才.{0,8}(?:说错|说得不对)|不是我|并非我|我(?:没|没有|未)(?:参与|负责)/.test(
      last?.answer_text ?? '',
    );
  const valid = (row: { evidence_refs: InterviewMemory['claims'][number]['evidence_refs'] }) =>
    row.evidence_refs.every((ref) => evidenceMatches(ref, turns));
  return {
    ...memory,
    // Disputed earlier extracts are omitted from working memory; original answers remain intact.
    claims: memory.claims.filter(
      (claim) =>
        valid(claim) &&
        (!correction || claim.evidence_refs.every((ref) => ref.turn_id === last?.id)),
    ),
    observations: memory.observations.filter(
      (row) => valid(row) && !(correction && row.goal === 'contribution'),
    ),
  };
}
export function applyMemory(
  memory: InterviewMemory | null,
  delta: InterviewMemoryDelta,
  snapshot: InterviewSnapshot,
  turns: InterviewTurn[],
): InterviewMemory {
  const base = reconcileMemory(memory, turns) ?? initialMemory();
  const goals = new Set(snapshot.knowledge.agent_release?.competencies.map((g) => g.id) ?? []);
  if (!goals.has(delta.focus) || delta.observations.some((x) => !goals.has(x.goal)))
    throw new ServiceError('invalid_model_output', 502, '观察目标不可用');
  for (const row of [...delta.observations, ...delta.claims])
    if (row.evidence_refs.some((e) => !evidenceMatches(e, turns)))
      throw new ServiceError('invalid_model_output', 502, '记忆引用无效');
  // Claims are quoted statements, never model-inferred candidate facts.
  for (const claim of delta.claims)
    if (!claim.evidence_refs.some((e) => e.quote === claim.text))
      throw new ServiceError('invalid_model_output', 502, '陈述必须使用原文');
  if (base.asked_intents.includes(delta.intent))
    throw new ServiceError('invalid_model_output', 502, '重复的问题意图');
  const observations = new Map(base.observations.map((x) => [x.goal, x]));
  delta.observations.forEach((x) => observations.set(x.goal, x));
  return {
    version: base.version + 1,
    ...(base.response ? { response: base.response } : {}),
    ...(base.communication_observed !== undefined
      ? { communication_observed: base.communication_observed }
      : {}),
    ...(base.introduction_complete !== undefined
      ? { introduction_complete: base.introduction_complete }
      : {}),
    ...(base.experience ? { experience: base.experience } : {}),
    ...(base.conversation ? { conversation: base.conversation } : {}),
    focus: delta.focus,
    observations: [...observations.values()],
    claims: [...base.claims, ...delta.claims]
      .filter((x, i, a) => a.findIndex((v) => v.text === x.text) === i)
      .slice(-24),
    asked_intents: [...base.asked_intents, delta.intent].slice(-18),
  };
}
