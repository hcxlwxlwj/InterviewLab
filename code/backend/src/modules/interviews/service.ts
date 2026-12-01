import { recordVoiceObservation, readVoiceAnalysis } from './voice/observations';
import type { VoiceCaptureObservation } from '@interviewlab/core';
import type { InterviewPreparationService } from './preparation';
import { experiencePolicy, knowledgeReady } from './experience';
import {
  participationPolicy,
  participationQuestion,
  isParticipationQuestion,
} from './participation';
import { INTERVIEW_V3 } from '@interviewlab/core';
import type { InterviewKnowledgeRuntime } from '@interviewlab/core';
import { initialMemory } from './agent/core/memory';
import { createGenerationStreams } from './streams';
import {
  setVoiceInputActivity,
  voicePublicationReady,
  type VoiceInputActivity,
} from './voice/activity';
import { randomUUID } from 'node:crypto';
import {
  INTERVIEW_PROMPT_VERSION,
  INTERVIEW_MAX_ANSWER,
  INTERVIEW_RUBRIC_VERSION,
  interviewDeadline,
  interviewDurationMinutes,
  interviewOpening,
  canSuggestInterviewFinish,
  nextQuestionPosition,
  type InterviewConfig,
  type InterviewKnowledgeProvider,
  type InterviewQuestion,
  type InterviewTurn,
  type RequestIdentity,
  type PageResult,
  type Interview,
} from '@interviewlab/core';
import type { Database, Transaction } from '../../database/connection';
import { withIdempotency, inputDigest } from '../../foundation/idempotency';
import { ServiceError } from '../../foundation/errors';
import { enqueueTask } from '../../tasks/service';
import type { TaskHandler } from '../../tasks/runner';
import { getJob } from '../../content/index';
import type { InterviewTurnAgent } from './agent/core/agent';
import { assertQuestion } from './agent/core/guardrails';
import {
  completedRetryIds,
  cancelInterviewTasks,
  eraseInterview,
  interviewEvent,
  loadInterview,
  newInterviewState,
  saveInterview,
  type InterviewState,
} from './repository';

export interface InterviewReportHooks {
  prepare?(tx: Transaction, state: InterviewState): Promise<void>;
  seal(tx: Transaction, state: InterviewState): Promise<void>;
  erase(tx: Transaction, owner: string, id: string): Promise<void>;
}
const invalid = (message = '当前状态不支持此操作') =>
  new ServiceError('invalid_state', 409, message);
const ended = (state: InterviewState) => ['completed', 'failed'].includes(state.view.status);
export function interviewInputDigest(state: InterviewState) {
  return inputDigest({
    configuration: state.view.configuration,
    extension_minutes: state.view.extension_minutes ?? 0,
    snapshot: state.snapshot,
    ...(state.snapshot?.prompt_version === INTERVIEW_V3 ||
    state.snapshot?.runtime_version === 'graph-v1'
      ? { memory: state.memory ?? null }
      : {}),
    plan: state.view.plan,
    turns: state.view.turns.map((t) => ({
      id: t.id,
      revision: t.revision,
      answer_status: t.answer_status,
      answer_text: t.answer_text,
      text: t.text,
    })),
  });
}
const fallbackTexts = [
  '请介绍你的学习背景，以及你对目标岗位的理解。',
  '面对一个不熟悉的问题，你通常怎样分析和验证自己的思路？',
  '请举例说明你如何判断一种方案是否适合当前约束。',
  '出现与预期不一致的结果时，你会怎样定位原因？',
  '请分享一次与他人协作时调整方案的经历。',
  '结合目标岗位，你还有哪些想补充的内容？',
];
function fallbackQuestion(state: InterviewState): InterviewQuestion {
  const item = state.snapshot?.knowledge.questions.find(
    (q) => !state.view.turns.some((t) => t.knowledge_question_id === q.id),
  );
  const projectOpening =
    !state.view.turns.length &&
    ['project_deep_dive', 'mixed'].includes(state.view.configuration.interview_type);
  const useTechnical =
    !projectOpening && state.view.configuration.interview_type === 'technical_qa' && item;
  return {
    text: projectOpening
      ? '请介绍一个你参与的项目，说明项目目标及你本人负责的部分。'
      : useTechnical
        ? item.text
        : (fallbackTexts.find((text) => !state.view.turns.some((t) => t.text === text)) ??
          fallbackTexts[5]),
    topic: useTechnical ? item.topic : '通用经历与分析',
    purpose: useTechnical ? item.intent : '通用流程提问，不预设个人事实',
    knowledge_question_id: useTechnical ? item.id : null,
    source_refs: useTechnical ? item.source_refs : [],
    evidence_refs: [],
  };
}
function addQuestion(state: InterviewState, question: InterviewQuestion, followUp: boolean) {
  const position = nextQuestionPosition(
    state.view.turns,
    followUp,
    interviewDurationMinutes(state.view),
  );
  if (!position) return false;
  state.view.turns.push({
    ...question,
    ...position,
    id: randomUUID(),
    generation_id: state.view.generation_id!,
    presented_at: null,
    answer_status: 'waiting',
    answer_text: null,
    revision: 0,
    input_mode: 'text_fallback',
    answered_at: null,
  });
  state.view.generation_status = 'ready';
  state.view.clarification = null;
  return true;
}
export function createInterviewsService(
  database: Database,
  knowledge: InterviewKnowledgeProvider,
  agent: InterviewTurnAgent,
  reports: InterviewReportHooks,
  realtimeKnowledge?: InterviewKnowledgeRuntime,
  readMaterial?: (
    owner: string,
    id: string,
    version: number,
  ) => Promise<import('@interviewlab/core').PersonalMaterial>,
  workflow?: {
    initialize: InterviewPreparationService['initialize'];
    request: InterviewPreparationService['request'];
  },
) {
  const streams = createGenerationStreams(database);
  async function seal(tx: Transaction, state: InterviewState, reason: string) {
    if (ended(state)) return;
    state.view.status = 'completed';
    state.view.ended_at = new Date().toISOString();
    state.view.end_reason = reason;
    state.view.generation_id = null;
    state.view.generation_status = 'idle';
    state.view.task_id = null;
    state.generationKind = null;
    await cancelInterviewTasks(tx.client, state.view.id);
    await saveInterview(tx.client, state);
    await reports.seal(tx, state);
    await interviewEvent(tx.client, state.view.id, 'finished', undefined, reason);
  }
  async function generate(
    tx: Transaction,
    state: InterviewState,
    kind: NonNullable<InterviewState['generationKind']>,
  ) {
    if (!agent.available)
      throw new ServiceError('capability_unavailable', 501, '请先配置服务端模型');
    state.view.generation_id = randomUUID();
    state.generationKind = kind;
    state.view.generation_status = 'pending';
    state.view.clarification = null;
    const task = await enqueueTask(tx, {
      owner_id: state.owner,
      type: `interviews.${kind === 'plan' ? 'plan' : 'advance'}.v1`,
      key: `${state.view.id}:${state.view.generation_id}`,
      input: {
        interview_id: state.view.id,
        generation_id: state.view.generation_id,
        kind,
        input_digest: interviewInputDigest(state),
      },
    });
    state.view.task_id = task.id;
  }
  const read = async (identity: RequestIdentity, id: string) =>
    (await loadInterview(database.pool, identity.owner_id, id)).view;
  async function mutate(
    identity: RequestIdentity,
    id: string,
    operation: string,
    key: string,
    body: { version: number },
    work: (tx: Transaction, state: InterviewState) => Promise<void>,
  ) {
    await withIdempotency(
      database,
      { owner_id: identity.owner_id, operation: `interviews.${id}.${operation}`, key, input: body },
      async (tx) => {
        const state = await loadInterview(tx.client, identity.owner_id, id, true);
        if (
          state.view.version !== body.version &&
          !(operation === 'finish' && !('final_answer' in body))
        )
          throw new ServiceError('version_conflict', 409, '面试状态已更新，请刷新后重试');
        if (!operation.startsWith('presented.')) state.view.version++;
        if (
          !ended(state) &&
          state.view.started_at &&
          Date.now() >=
            interviewDeadline(state.view.started_at, interviewDurationMinutes(state.view))
        )
          await seal(tx, state, 'hard_deadline');
        else {
          await work(tx, state);
          await saveInterview(tx.client, state);
        }
        return { id };
      },
    );
    const view = await read(identity, id);
    if (
      realtimeKnowledge &&
      view.status === 'in_progress' &&
      view.generation_status === 'ready' &&
      !isParticipationQuestion(view.turns.at(-1)?.purpose ?? '')
    ) {
      const state = await loadInterview(database.pool, identity.owner_id, id);
      if (state.snapshot)
        realtimeKnowledge.prefetch(view.configuration, state.snapshot.knowledge, state.memory);
    }
    return view;
  }
  function currentTurn(state: InterviewState, turnId: string) {
    const turn = state.view.turns.at(-1);
    if (!turn || turn.id !== turnId || turn.answer_status !== 'waiting')
      throw invalid('当前问题已变化或已经提交');
    return turn;
  }
  function answer(state: InterviewState, turnId: string, text: string | null) {
    const turn = currentTurn(state, turnId);
    const now = new Date().toISOString();
    turn.presented_at ??= now;
    turn.answered_at = now;
    turn.revision = 1;
    turn.answer_status = text === null ? 'skipped' : 'answered';
    turn.answer_text = text;
    state.view.clarification = null;
  }
  function appendAnswer(turn: InterviewTurn, addition: string) {
    const text = [turn.answer_text, addition.trim()].filter(Boolean).join('\n');
    if (text.length > INTERVIEW_MAX_ANSWER)
      throw new ServiceError('unsupported_input', 400, '追加后回答超过字数上限，请缩短补充内容。');
    if (addition.trim()) {
      turn.answer_text = text;
      turn.revision++;
      turn.answered_at = new Date().toISOString();
    }
  }
  function waitForTimeDecision(state: InterviewState) {
    state.view.generation_id = randomUUID();
    state.view.generation_status =
      state.view.turns.at(-1)?.answer_status === 'waiting' ? 'ready' : 'idle';
    state.view.task_id = null;
    state.generationKind = null;
  }
  async function advanceAfterAnswer(tx: Transaction, state: InterviewState) {
    await cancelInterviewTasks(tx.client, state.view.id);
    if (state.retryQuestion) await seal(tx, state, 'single_retry_complete');
    else if (Date.now() >= Date.parse(state.view.target_at!)) waitForTimeDecision(state);
    else {
      const notice =
        state.snapshot?.prompt_version === INTERVIEW_V3 ||
        state.snapshot?.runtime_version === 'graph-v1'
          ? participationPolicy(state.view)
          : null;
      if (notice?.level === 'ended') {
        await seal(tx, state, `participation:${notice.reason}`);
      } else if (notice) {
        state.view.generation_id = randomUUID();
        state.view.task_id = null;
        state.generationKind = null;
        if (
          !addQuestion(
            state,
            participationQuestion(notice, state.view),
            state.view.turns.at(-1)!.follow_up_index < 2,
          )
        )
          await seal(tx, state, 'questions_complete');
        else
          await interviewEvent(
            tx.client,
            state.view.id,
            'participation_notice',
            notice.turn_id,
            notice.level,
          );
      } else await generate(tx, state, 'advance');
    }
  }
  async function create(identity: RequestIdentity, config: InterviewConfig, key: string) {
    if (config.interview_type === 'project_deep_dive')
      throw new ServiceError('unsupported_input', 400, '项目深挖已合入专业面和业务面，请重新选择');
    if (config.duration_minutes < 10)
      throw new ServiceError('unsupported_input', 400, '面试时长至少为10分钟');
    const job = getJob(config.job);
    if (!job || !job.stages.includes(config.career_stage))
      throw new ServiceError('unsupported_input', 400, '岗位或阶段不可用');
    const ref = await withIdempotency(
      database,
      { owner_id: identity.owner_id, operation: 'interviews.create', key, input: config },
      async (tx) => {
        const state = newInterviewState(identity.owner_id, config);
        if (workflow)
          state.view.preparation = { status: 'pending', task_id: null, error_code: null };
        await saveInterview(tx.client, state);
        return { id: state.view.id };
      },
    );
    return workflow ? workflow.initialize(identity, ref.id) : read(identity, ref.id);
  }
  async function start(
    identity: RequestIdentity,
    id: string,
    body: { version: number },
    key: string,
  ) {
    const before = await loadInterview(database.pool, identity.owner_id, id);
    if (before.view.preparation && !['ready', 'fallback'].includes(before.view.preparation.status))
      throw invalid('面试仍在准备，请等待或选择简化流程');
    // Knowledge I/O must never hold the business transaction open.
    const frozen = before.snapshot ?? {
      interview_type: before.view.configuration.interview_type,
      personal_material:
        before.view.configuration.resume_ref && readMaterial
          ? await readMaterial(
              identity.owner_id,
              before.view.configuration.resume_ref.id,
              before.view.configuration.resume_ref.version,
            )
          : undefined,
      job_title: getJob(before.view.configuration.job)?.title ?? before.view.configuration.job,
      knowledge: await knowledge.read(before.view.configuration),
      prompt_version: INTERVIEW_PROMPT_VERSION,
      rubric_version: INTERVIEW_RUBRIC_VERSION,
      model: agent.model,
    };
    if (frozen.knowledge.agent_release && !frozen.runtime_version)
      frozen.prompt_version = INTERVIEW_V3;
    return mutate(identity, id, 'start', key, body, async (_tx, state) => {
      if (state.view.status !== 'ready') throw invalid();
      if (state.view.preparation && !['ready', 'fallback'].includes(state.view.preparation.status))
        throw invalid('面试准备尚未完成');
      if (
        frozen.runtime_version === 'graph-v1' &&
        frozen.personal_material &&
        !(
          await _tx.client.query(
            'SELECT id FROM resume_materials WHERE id=$1 AND owner_id=$2 AND NOT deleted FOR SHARE',
            [frozen.personal_material.id, identity.owner_id],
          )
        ).rowCount
      )
        throw new ServiceError('not_found', 404, '简历已不可用');
      if (!agent.available) throw new ServiceError('capability_unavailable', 501, '模型尚未配置');
      state.snapshot = frozen;
      if (frozen.prompt_version === INTERVIEW_V3 || frozen.runtime_version === 'graph-v1')
        state.memory = initialMemory();
      state.view.job_title = frozen.job_title;
      state.view.started_at = new Date().toISOString();
      state.view.target_at = new Date(
        Date.now() + state.view.configuration.duration_minutes * 60000,
      ).toISOString();
      state.view.deadline_at = new Date(
        interviewDeadline(state.view.started_at!, interviewDurationMinutes(state.view)),
      ).toISOString();
      state.view.status = 'in_progress';
      if (state.retryQuestion) {
        state.view.generation_id = randomUUID();
        state.view.plan = [state.retryQuestion.topic];
        addQuestion(state, state.retryQuestion, false);
      } else {
        // The opening is protocol, not a pre-generated question sequence. Subsequent
        // questions are generated only after the candidate has actually answered.
        state.view.generation_id = randomUUID();
        state.view.plan = frozen.preparation_plan?.goals.map((g) => g.focus) ?? [
          '了解候选人',
          '根据当场陈述展开交流',
          '结合岗位交流与收尾',
        ];
        addQuestion(
          state,
          interviewOpening(
            frozen.job_title,
            frozen.preparation_plan?.policy ? state.view.configuration : undefined,
          ),
          false,
        );
      }
    });
  }
  async function readReportState(identity: RequestIdentity, id: string, tx?: Transaction) {
    const db = tx?.client ?? database.pool;
    const state = await loadInterview(db, identity.owner_id, id);
    state.answerSources = [];
    if (!ended(state)) return state;
    return state;
  }
  async function readFinalized(identity: RequestIdentity, id: string) {
    const state = await loadInterview(database.pool, identity.owner_id, id);
    if (!ended(state) || !state.snapshot) throw invalid('面试尚未结束');
    return state;
  }
  const handler: TaskHandler = async (task, signal) => {
    const queuedMs = Date.now() - task.created_at.getTime();
    const input = task.payload as {
      interview_id: string;
      generation_id: string;
      kind: InterviewState['generationKind'];
      input_digest: string;
    };
    const state = await loadInterview(database.pool, task.owner_id, input.interview_id);
    if (
      !state.snapshot ||
      state.view.status !== 'in_progress' ||
      state.view.generation_id !== input.generation_id ||
      interviewInputDigest(state) !== input.input_digest
    )
      return { result_ref: null };
    const retrievalStarted = performance.now();
    const retrieval =
      (state.snapshot.prompt_version === INTERVIEW_V3 ||
        state.snapshot.runtime_version === 'graph-v1') &&
      realtimeKnowledge
        ? !knowledgeReady(experiencePolicy(state.view)) &&
          !state.snapshot.resume_analysis?.facts.length
          ? {
              release: state.snapshot.knowledge.content_version,
              chunks: [],
              mode: 'empty' as const,
              missing_reason: '正在了解真实项目背景，暂不检索专业内容',
            }
          : await realtimeKnowledge.context(
              state.view.configuration,
              state.snapshot.knowledge,
              state.memory ?? null,
              state.view.turns.at(-1)?.answer_text ?? '',
              signal,
            )
        : null;
    let lastPreview = 0;
    const context = retrieval
      ? {
          queued_ms: queuedMs,
          retrieval_ms: performance.now() - retrievalStarted,
          memory: state.memory ?? null,
          retrieval,
          preview: async (value: import('@interviewlab/core').InterviewPreview) => {
            if ((value.text || value.acknowledgement) && performance.now() - lastPreview < 200)
              return;
            lastPreview = performance.now();
            await streams.preview(task, input.generation_id, value);
          },
        }
      : undefined;
    if (input.kind === 'plan')
      throw new ServiceError('unsupported_input', 409, '旧版出题任务已停用，请新建面试');
    const next = await agent.advance(
      state.view,
      state.snapshot,
      input.kind === 'clarify',
      signal,
      task.attempts > 1,
      context,
    );
    if (next?.question) assertQuestion(next.question, state.snapshot, state.view.turns);
    if (
      next?.action === 'finish' &&
      ([INTERVIEW_PROMPT_VERSION, INTERVIEW_V3].includes(state.snapshot.prompt_version) ||
        state.snapshot.runtime_version === 'graph-v1') &&
      !canSuggestInterviewFinish(state.view)
    )
      throw new ServiceError('invalid_model_output', 502, '交流尚未展开，不能提前结束');
    if (
      next?.action === 'follow_up' &&
      (state.view.turns.at(-1)?.follow_up_index === 2 ||
        state.view.turns.at(-1)?.answer_status !== 'answered')
    )
      throw new ServiceError('invalid_model_output', 502, '追问超过预算或缺少有效回答');
    return {
      result_ref: { id: state.view.id, version: state.view.version + 1 },
      publicationReady: (tx) =>
        voicePublicationReady(
          tx.client,
          state.view.id,
          input.generation_id,
          state.view.turns.at(-1)!.id,
        ),
      lock: async (tx) => {
        try {
          await loadInterview(tx.client, task.owner_id, input.interview_id, true);
          return true;
        } catch (e) {
          if (e instanceof ServiceError && e.statusCode === 404) return false;
          throw e;
        }
      },
      commit: async (tx) => {
        const fresh = await loadInterview(tx.client, task.owner_id, input.interview_id, true);
        if (
          fresh.view.status !== 'in_progress' ||
          fresh.view.generation_id !== input.generation_id ||
          interviewInputDigest(fresh) !== input.input_digest
        )
          return false;
        fresh.view.version++;
        if (
          Date.now() >=
          interviewDeadline(fresh.view.started_at!, interviewDurationMinutes(fresh.view))
        ) {
          await seal(tx, fresh, 'hard_deadline');
          return;
        }
        if (
          input.kind !== 'clarify' &&
          fresh.view.turns.length &&
          Date.now() >= Date.parse(fresh.view.target_at!)
        ) {
          waitForTimeDecision(fresh);
          await saveInterview(tx.client, fresh);
          return;
        }
        if (next?.action === 'clarify') {
          fresh.view.clarification = next.clarification;
          fresh.view.generation_status = 'ready';
          await interviewEvent(
            tx.client,
            fresh.view.id,
            'clarify_question',
            fresh.view.turns.at(-1)?.id,
            next.clarification!,
          );
        } else if (
          next?.action === 'finish' ||
          !next?.question ||
          !addQuestion(fresh, next.question, next.action === 'follow_up')
        ) {
          await seal(tx, fresh, 'questions_complete');
          return;
        }
        if (next?.memory) fresh.memory = next.memory;
        if (retrieval && next?.question) {
          fresh.retrievals ??= {};
          fresh.retrievals[fresh.view.turns.at(-1)!.id] = next.retrieval ?? retrieval;
        }
        await saveInterview(tx.client, fresh);
      },
    };
  };
  return {
    streams,
    profiles: (config: Pick<InterviewConfig, 'job' | 'career_stage'>) =>
      realtimeKnowledge?.profiles(config),
    read,
    create,
    start,
    prepare: (
      identity: RequestIdentity,
      id: string,
      body: { version: number; mode: 'personalized' | 'fallback' },
      key: string,
    ) => {
      if (!workflow) throw new ServiceError('capability_unavailable', 501, '准备能力未接入');
      return workflow.request(identity, id, body, key);
    },
    readFinalized,
    readReportState,
    async readPracticeHistory(identity: RequestIdentity, id: string) {
      await readFinalized(identity, id);
      const states: InterviewState[] = [];
      for (const retry of await completedRetryIds(database.pool, identity.owner_id, id))
        states.push(await loadInterview(database.pool, identity.owner_id, retry.id));
      return states.reverse();
    },
    readAnalysisState: readReportState,
    lock: (tx: Transaction, identity: RequestIdentity, id: string) =>
      loadInterview(tx.client, identity.owner_id, id, true),
    async list(
      identity: RequestIdentity,
      query: { limit: number; cursor?: string; status?: string; job?: string },
    ): Promise<PageResult<Interview>> {
      let cursor: { at: string; id: string; fingerprint: string } | null = null;
      const fingerprint = inputDigest({ status: query.status, job: query.job });
      if (query.cursor) {
        try {
          cursor = JSON.parse(Buffer.from(query.cursor, 'base64url').toString());
          if (
            !cursor ||
            cursor.fingerprint !== fingerprint ||
            typeof cursor.at !== 'string' ||
            !Number.isFinite(Date.parse(cursor.at)) ||
            new Date(cursor.at).toISOString() !== cursor.at ||
            !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(cursor.id)
          )
            throw new Error();
        } catch {
          throw new ServiceError('unsupported_input', 400, '分页游标无效');
        }
      }
      const rows = await database.pool.query<{ id: string; created_at: Date }>(
        `SELECT id,created_at FROM interviews WHERE owner_id=$1 AND deleted_at IS NULL
        AND ($2::text IS NULL OR status=$2) AND ($3::text IS NULL OR configuration->>'job'=$3)
        AND ($4::timestamptz IS NULL OR (created_at,id)<($4::timestamptz,$5::uuid)) ORDER BY created_at DESC,id DESC LIMIT $6`,
        [
          identity.owner_id,
          query.status ?? null,
          query.job ?? null,
          cursor?.at ?? null,
          cursor?.id ?? null,
          query.limit + 1,
        ],
      );
      const page = rows.rows.slice(0, query.limit);
      const last = page.at(-1);
      return {
        items: await Promise.all(page.map((r) => read(identity, r.id))),
        next_cursor:
          rows.rows.length > query.limit && last
            ? Buffer.from(
                JSON.stringify({ at: last.created_at.toISOString(), id: last.id, fingerprint }),
              ).toString('base64url')
            : null,
      };
    },
    patch: (
      identity: RequestIdentity,
      id: string,
      body: { version: number; configuration: InterviewConfig },
      key: string,
    ) =>
      mutate(identity, id, 'patch', key, body, async (_tx, state) => {
        if (body.configuration.interview_type === 'project_deep_dive')
          throw new ServiceError(
            'unsupported_input',
            400,
            '项目深挖已合入专业面和业务面，请重新选择',
          );
        if (!['draft', 'ready'].includes(state.view.status) || state.retryQuestion) throw invalid();
        if (body.configuration.duration_minutes < 10)
          throw new ServiceError('unsupported_input', 400, '面试时长至少为10分钟');
        const job = getJob(body.configuration.job);
        if (!job || !job.stages.includes(body.configuration.career_stage))
          throw new ServiceError('unsupported_input', 400, '岗位或阶段不可用');
        await cancelInterviewTasks(_tx.client, id);
        state.snapshot = null;
        if (state.view.preparation)
          state.view.preparation = { status: 'pending', task_id: null, error_code: null };
        state.view.configuration = body.configuration;
      }),
    extend: (identity: RequestIdentity, id: string, body: { version: number }, key: string) =>
      mutate(identity, id, 'extend', key, body, async (tx, state) => {
        if (
          state.view.status !== 'in_progress' ||
          state.retryQuestion ||
          !state.view.target_at ||
          Date.now() < Date.parse(state.view.target_at)
        )
          throw invalid('到设定时长后可以继续面试');
        await cancelInterviewTasks(tx.client, id);
        state.view.extension_minutes = (state.view.extension_minutes ?? 0) + 5;
        state.view.target_at = new Date(Date.parse(state.view.target_at) + 5 * 60000).toISOString();
        state.view.deadline_at = new Date(
          Date.parse(state.view.deadline_at!) + 5 * 60000,
        ).toISOString();
        waitForTimeDecision(state);
        if (
          state.view.turns.at(-1)?.answer_status === 'answered' ||
          state.view.turns.at(-1)?.answer_status === 'skipped'
        )
          await generate(tx, state, 'advance');
        await interviewEvent(tx.client, id, 'time_extended');
      }),
    pause: (identity: RequestIdentity, id: string, body: { version: number }, key: string) =>
      mutate(identity, id, 'pause', key, body, async (tx, state) => {
        if (state.view.status !== 'in_progress') throw invalid();
        state.view.status = 'paused';
        await cancelInterviewTasks(tx.client, id);
        state.view.generation_id = null;
        state.view.generation_status = 'idle';
        state.view.task_id = null;
      }),
    resume: (identity: RequestIdentity, id: string, body: { version: number }, key: string) =>
      mutate(identity, id, 'resume', key, body, async (tx, state) => {
        if (state.view.status !== 'paused') throw invalid();
        state.view.status = 'in_progress';
        const waiting = state.view.turns.at(-1)?.answer_status === 'waiting';
        if (!waiting) {
          if (state.view.turns.length && Date.now() >= Date.parse(state.view.target_at!))
            waitForTimeDecision(state);
          else await generate(tx, state, state.view.turns.length ? 'advance' : 'plan');
        } else {
          state.view.generation_status = 'ready';
          state.generationKind = null;
        }
      }),
    answer: (
      identity: RequestIdentity,
      id: string,
      turnId: string,
      body: { version: number; text: string; input_mode?: 'text_fallback' | 'voice' },
      key: string,
    ) =>
      mutate(identity, id, `answer.${turnId}`, key, body, async (tx, state) => {
        if (state.view.status !== 'in_progress' || state.view.generation_status === 'pending')
          throw invalid();
        if (!body.text.trim()) throw new ServiceError('unsupported_input', 400, '回答不能为空');
        answer(state, turnId, body.text);
        state.view.turns.at(-1)!.input_mode = body.input_mode ?? 'text_fallback';
        await reports.prepare?.(tx, state);
        await advanceAfterAnswer(tx, state);
      }),
    interruptVoice: (
      identity: RequestIdentity,
      id: string,
      body: { version: number },
      key: string,
    ) =>
      mutate(identity, id, 'voice-interrupt', key, body, async (tx, state) => {
        if (
          state.view.status !== 'in_progress' ||
          state.view.generation_status !== 'pending' ||
          state.view.turns.at(-1)?.answer_status !== 'answered'
        )
          throw invalid();
        await cancelInterviewTasks(tx.client, id);
        state.view.generation_id = null;
        state.view.generation_status = 'idle';
        state.view.task_id = null;
        state.generationKind = null;
        await interviewEvent(tx.client, id, 'voice_interrupt', state.view.turns.at(-1)!.id);
      }),
    continueVoice: (
      identity: RequestIdentity,
      id: string,
      turnId: string,
      body: { version: number; text: string },
      key: string,
    ) =>
      mutate(identity, id, `voice-continue.${turnId}`, key, body, async (tx, state) => {
        const turn = state.view.turns.at(-1);
        if (
          state.view.status !== 'in_progress' ||
          !['idle', 'pending', 'failed'].includes(state.view.generation_status) ||
          (state.view.generation_status === 'pending' && turn?.input_mode !== 'voice') ||
          turn?.id !== turnId ||
          turn.answer_status !== 'answered'
        )
          throw invalid();
        if (!body.text.trim()) {
          if (state.view.generation_status === 'pending') throw invalid('下一题仍在生成中');
          await advanceAfterAnswer(tx, state);
          return;
        }
        appendAnswer(turn, body.text);
        if (body.text.trim()) turn.input_mode = 'voice';
        await reports.prepare?.(tx, state);
        await advanceAfterAnswer(tx, state);
      }),
    recordVoiceObservation: (
      identity: RequestIdentity,
      id: string,
      turnId: string,
      value: VoiceCaptureObservation,
    ) => recordVoiceObservation(database, identity, id, turnId, value),
    readVoiceAnalysis: (identity: RequestIdentity, id: string) =>
      readVoiceAnalysis(database, identity, id),
    async recordVoicePlayback(
      identity: RequestIdentity,
      id: string,
      turnId: string,
      value: { speech_id: string; played_ms: number; interrupted: boolean },
    ) {
      await database.transaction(async (tx) => {
        const state = await loadInterview(tx.client, identity.owner_id, id, true);
        if (!state.view.turns.some((t) => t.id === turnId)) throw invalid();
        await interviewEvent(tx.client, id, 'voice_playback', turnId, JSON.stringify(value));
      });
    },
    setVoiceInputActivity: (identity: RequestIdentity, id: string, activity: VoiceInputActivity) =>
      setVoiceInputActivity(database, identity, id, activity),
    presented: (
      identity: RequestIdentity,
      id: string,
      turnId: string,
      body: { version: number },
      key: string,
    ) =>
      mutate(identity, id, `presented.${turnId}`, key, body, async (_tx, state) => {
        if (state.view.status !== 'in_progress') throw invalid();
        currentTurn(state, turnId).presented_at ??= new Date().toISOString();
      }),
    action: (
      identity: RequestIdentity,
      id: string,
      turnId: string,
      body: { version: number; action: 'skip' | 'repeat_question' | 'clarify_question' },
      key: string,
    ) =>
      mutate(identity, id, `action.${turnId}`, key, body, async (tx, state) => {
        if (state.view.status !== 'in_progress' || state.view.generation_status === 'pending')
          throw invalid();
        const turn = currentTurn(state, turnId);
        await interviewEvent(tx.client, id, body.action, turnId);
        if (body.action === 'skip') {
          answer(state, turnId, null);
          await advanceAfterAnswer(tx, state);
        } else if (body.action === 'clarify_question') await generate(tx, state, 'clarify');
        else state.view.clarification = turn.text;
      }),
    finish: (
      identity: RequestIdentity,
      id: string,
      body: {
        version: number;
        reason: string;
        final_answer?: { turn_id: string; text: string; input_mode?: 'text_fallback' | 'voice' };
      },
      key: string,
    ) =>
      mutate(identity, id, 'finish', key, body, async (tx, state) => {
        if (ended(state)) return;
        if (!['in_progress', 'paused'].includes(state.view.status)) throw invalid();
        if (body.final_answer) {
          const turn = state.view.turns.at(-1);
          if (turn?.id === body.final_answer.turn_id && turn.answer_status === 'answered') {
            if (turn.answer_text?.trim() !== body.final_answer.text.trim())
              appendAnswer(turn, body.final_answer.text);
          } else answer(state, body.final_answer.turn_id, body.final_answer.text);
          if (body.final_answer.input_mode)
            state.view.turns.at(-1)!.input_mode = body.final_answer.input_mode;
        }
        await seal(tx, state, body.reason);
      }),
    retryGeneration: (
      identity: RequestIdentity,
      id: string,
      body: { version: number; fallback: boolean },
      key: string,
    ) =>
      mutate(identity, id, 'retry-generation', key, body, async (tx, state) => {
        if (state.view.status !== 'in_progress' || state.view.generation_status !== 'failed')
          throw invalid();
        if (body.fallback && state.generationKind === 'clarify') {
          state.view.generation_status = 'ready';
          state.view.task_id = null;
          state.view.generation_id = randomUUID();
          state.view.clarification = '澄清暂时不可用，请按原题作答或选择跳过。';
          state.generationKind = null;
        } else if (body.fallback) {
          state.view.generation_id = randomUUID();
          const q = fallbackQuestion(state);
          if (state.view.turns.length && Date.now() >= Date.parse(state.view.target_at!))
            waitForTimeDecision(state);
          else if (!addQuestion(state, q, false)) await seal(tx, state, 'questions_complete');
          else {
            if (!state.view.plan.length) state.view.plan = [q.topic];
            await interviewEvent(tx.client, id, 'fallback_question');
          }
        } else
          await generate(
            tx,
            state,
            state.generationKind ?? (state.view.turns.length ? 'advance' : 'plan'),
          );
      }),
    async createRetry(
      identity: RequestIdentity,
      id: string,
      body: { turn_id: string; revision: number; goal: string },
      key: string,
    ) {
      const original = await readReportState(identity, id);
      if (!ended(original) || !original.snapshot) throw invalid('面试尚未结束');
      const sourceTurn = original.view.turns.find(
        (t) =>
          t.id === body.turn_id && t.revision === body.revision && t.answer_status === 'answered',
      );
      if (!sourceTurn) throw invalid('重练来源回答不可用');
      const group = original.view.turns
        .filter((t) => t.main_question_index === sourceTurn.main_question_index)
        .sort((a, b) => a.follow_up_index - b.follow_up_index);
      const turn =
        group.find((t) => t.follow_up_index === 0 && t.answer_status === 'answered') ?? sourceTurn;
      const followups = group.filter((t) => t.follow_up_index > 0).map((t) => t.text);
      const ref = await withIdempotency(
        database,
        { owner_id: identity.owner_id, operation: `interviews.${id}.retry`, key, input: body },
        async (tx) => {
          // Lock the source so deletion cannot race creation.
          await loadInterview(tx.client, identity.owner_id, id, true);
          const state = newInterviewState(identity.owner_id, original.view.configuration);
          state.snapshot = original.snapshot;
          if (original.snapshot?.runtime_version === 'graph-v1')
            state.view.preparation = { status: 'ready', task_id: null, error_code: null };
          state.retryQuestion = {
            stage: turn.stage,
            text: followups.length
              ? `${turn.text}\n请结合原题追问完善回答：\n${followups.map((q, i) => `${i + 1}. ${q}`).join('\n')}`
              : turn.text,
            topic: turn.topic,
            purpose: turn.purpose,
            knowledge_question_id: turn.knowledge_question_id,
            source_refs: turn.source_refs,
            evidence_refs: [],
          };
          state.view.parent_interview_id = id;
          const source = original.answerSources?.find((s) => s.turn.id === turn.id);
          const rootTurn = source
            ? (await loadInterview(tx.client, identity.owner_id, id)).view.turns.find(
                (t) => t.id === source.original_turn_id,
              )!
            : turn;
          state.view.parent_turn_id = rootTurn.id;
          state.view.parent_revision = rootTurn.revision;
          state.view.retry_goal = body.goal;
          await saveInterview(tx.client, state);
          return { id: state.view.id };
        },
      );
      return read(identity, ref.id);
    },
    async delete(identity: RequestIdentity, id: string, body: { version: number }, key: string) {
      await withIdempotency(
        database,
        { owner_id: identity.owner_id, operation: `interviews.${id}.delete`, key, input: body },
        async (tx) => {
          const state = await loadInterview(tx.client, identity.owner_id, id, true);
          if (state.view.version !== body.version)
            throw new ServiceError('version_conflict', 409, '面试状态已更新');
          await cancelInterviewTasks(tx.client, id);
          await reports.erase(tx, identity.owner_id, id);
          await eraseInterview(tx.client, identity.owner_id, id);
          return { id };
        },
      );
    },
    handlers: { 'interviews.plan.v1': handler, 'interviews.advance.v1': handler },
    async maintain() {
      await streams.cleanup();
      const rows = await database.pool.query<{
        id: string;
        owner_id: string;
      }>(`SELECT id,owner_id FROM interviews WHERE deleted_at IS NULL AND
        status IN ('in_progress','paused') AND (started_at<=now()-(greatest(10,(configuration->>'duration_minutes')::integer)+extension_minutes+2)*interval '1 minute' OR
        (generation_status='pending' AND EXISTS (SELECT 1 FROM tasks t WHERE t.id=interviews.task_id AND t.status='failed' AND (t.attempts>=t.max_attempts OR t.error_code='unsupported_task_type'))))
        ORDER BY started_at LIMIT 100`);
      for (const row of rows.rows)
        await database.transaction(async (tx) => {
          let state: InterviewState;
          try {
            state = await loadInterview(tx.client, row.owner_id, row.id, true);
          } catch (e) {
            if (e instanceof ServiceError && e.statusCode === 404) return;
            throw e;
          }
          if (ended(state)) return;
          if (
            Date.now() >=
            interviewDeadline(state.view.started_at!, interviewDurationMinutes(state.view))
          ) {
            state.view.version++;
            await seal(tx, state, 'hard_deadline');
          } else if (state.view.generation_status === 'pending' && state.view.task_id) {
            const task = await tx.client.query(
              'SELECT status,attempts,max_attempts,error_code FROM tasks WHERE id=$1',
              [state.view.task_id],
            );
            const t = task.rows[0];
            if (
              t?.status === 'failed' &&
              (t.attempts >= t.max_attempts || t.error_code === 'unsupported_task_type')
            ) {
              state.view.generation_status = 'failed';
              state.view.version++;
              await saveInterview(tx.client, state);
            }
          }
        });
    },
  };
}
export type LiveInterviewsService = ReturnType<typeof createInterviewsService>;
