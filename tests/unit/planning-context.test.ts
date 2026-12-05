import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FEEDBACK_INTERVIEW_GOALS,
  type InterviewConfig,
  type InterviewKnowledge,
} from '@interviewlab/core';
import { JOBS, getJob, templateJd } from '../../code/backend/src/content/index';
import {
  buildCatalog,
  catalogSources,
  planningRoleContext,
  PROFILE_GOALS,
} from '../../code/backend/src/modules/knowledge/catalog';
import { structuredInterviewKnowledge } from '../../code/backend/src/modules/interviews/agent/knowledge/index';
import { createWorkflowModels } from '../../code/backend/src/modules/interviews/agent/core/planner';
import { loadConfig } from '../../code/backend/src/foundation/config';

const configuration: InterviewConfig = {
  job: 'web-frontend',
  career_stage: 'internship',
  interview_type: 'technical_qa',
  duration_minutes: 10,
  difficulty: '基础',
  interviewer_style: '标准',
  interaction_mode: 'text_fallback',
};
const job = getJob(configuration.job)!;
const knowledge: InterviewKnowledge = {
  content_version: 'synthetic',
  questions: job.questions,
  sources: [],
  missing_reason: null,
};
const response = (value: unknown) =>
  new Response(
    JSON.stringify({
      id: 'planning-test',
      object: 'chat.completion',
      model: 'ecnu-plus',
      created: 0,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: { role: 'assistant', content: JSON.stringify(value) },
        },
      ],
    }),
    { headers: { 'content-type': 'application/json' } },
  );

test('planning freezes existing role duties and requirements independently from candidate claims', () => {
  const role = planningRoleContext(configuration);
  assert.equal(role.job_id, job.id);
  assert.equal(role.job_version, job.version);
  assert.deepEqual(role.responsibilities, job.responsibilities);
  assert.deepEqual(role.requirements, job.requirements);
  assert.deepEqual(role.source_refs, job.source_refs);
  assert.equal(role.usage, 'role_requirements_not_candidate_evidence');
  role.requirements.push('仅改变本次快照');
  assert.ok(!job.requirements.includes('仅改变本次快照'));
  assert.throws(() => planningRoleContext({ ...configuration, job: 'nonexistent-test-role' }));
});

test('planning separates business tasks and HR arrangements from technical question material, and fills whole-session coverage', async () => {
  for (const type of ['technical_qa', 'business_scenario', 'mixed', 'hr'] as const) {
    const cfg = { ...configuration, interview_type: type };
    let supplied: { input: ReturnType<typeof JSON.parse>; system: string } | undefined;
    const models = createWorkflowModels(loadConfig({ LLM_API_KEY: 'test' }), async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      const { input } = JSON.parse(body.messages[1].content);
      supplied = { input, system: body.messages[0].content };
      return response({
        opening: '请简要介绍你的学习背景。',
        goals: [{ goal: PROFILE_GOALS[type][0], focus: '了解岗位相关依据', evidence_indices: [] }],
        limitations: [],
      });
    });
    const recent = [{ opening: '请简要介绍你的学习背景。', topics: ['漏斗分析'] }];
    const plan = await models.prepare(
      cfg,
      knowledge,
      undefined,
      new AbortController().signal,
      false,
      undefined,
      recent,
    );
    assert.notEqual(plan.opening, recent[0].opening);
    assert.ok(plan.entry_topic && !recent[0].topics.includes(plan.entry_topic));
    assert.ok(supplied);
    const { input } = supplied;
    assert.deepEqual(input.recent_interviewer_topics, recent);
    assert.deepEqual(input.job_context.responsibilities, job.responsibilities);
    assert.deepEqual(input.job_context.requirements, job.requirements);
    assert.equal(input.job_context.usage, 'role_requirements_not_candidate_evidence');
    assert.equal(input.resume, null);
    if (type === 'hr' || type === 'business_scenario')
      assert.deepEqual(input.question_materials, []);
    else assert.ok(input.question_materials.length);
    if (type === 'business_scenario' || type === 'mixed')
      assert.deepEqual(input.task_context, job.responsibilities);
    assert.match(supplied.system, /不是候选人已做过或已掌握的事实/);
    assert.deepEqual(plan.role_context, planningRoleContext(cfg));
    assert.ok(plan.goals.length <= 6);
    assert.equal(new Set(plan.goals.map((g) => g.goal)).size, plan.goals.length);
    if (type === 'hr')
      assert.deepEqual(
        plan.goals.slice(0, 3).map((g) => g.goal),
        ['motivation', 'availability', 'expectations'],
      );
    else
      for (const options of Object.values(FEEDBACK_INTERVIEW_GOALS))
        if (options.length)
          assert.ok(plan.goals.some((g) => (options as readonly string[]).includes(g.goal)));
  }
});

test('the preparation budget is exactly the eight questions of its own template', async () => {
  const cfg = {
    ...configuration,
    job: 'web-frontend',
    interview_type: 'mixed' as const,
  };
  const template = getJob(cfg.job)!;
  const retrieved = await structuredInterviewKnowledge.read(cfg);
  const templateIds = new Set(template.questions.map((question) => question.id));
  const rank = ['基础', '进阶', '挑战'];

  assert.equal(retrieved.content_version, `${template.id}:${template.version}`);
  assert.equal(retrieved.questions.length, 8);
  assert.deepEqual(
    retrieved.sources.map((source) => source.id),
    template.source_refs,
  );
  assert.equal(retrieved.missing_reason, null);
  // v3 retired every supplement layer, so the budget can only be the template's own questions.
  assert.ok(retrieved.questions.every((question) => templateIds.has(question.id)));
  const difficulties = retrieved.questions.map((question) => rank.indexOf(question.difficulty));
  assert.deepEqual(
    [...difficulties].sort((a, b) => a - b),
    difficulties,
  );
  assert.equal(new Set(retrieved.questions.map((question) => question.topic)).size, 8);
  let supplied: { input: ReturnType<typeof JSON.parse> } | undefined;
  const models = createWorkflowModels(loadConfig({ LLM_API_KEY: 'test' }), async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    supplied = { input: JSON.parse(body.messages[1].content).input };
    return response({
      opening: '请简要介绍你的学习背景。',
      goals: [{ goal: PROFILE_GOALS.mixed[0], focus: '了解岗位相关依据', evidence_indices: [] }],
      limitations: [],
    });
  });
  await models.prepare(cfg, retrieved, undefined, new AbortController().signal);
  assert.ok(supplied);
  assert.deepEqual(
    supplied.input.question_materials.map((material: { id: string }) => material.id),
    retrieved.questions.slice(0, 8).map((question) => question.id),
  );
  assert.ok(
    supplied.input.question_materials.every((material: { id: string }) =>
      templateIds.has(material.id),
    ),
  );
});

test('business work judgement uses template business scenarios without technical-exam or HR material', async () => {
  const documents = buildCatalog();
  const kinds = documents.reduce<Record<string, number>>((tally, doc) => {
    tally[doc.kind] = (tally[doc.kind] ?? 0) + 1;
    return tally;
  }, {});
  // v3 keeps only profiles, template questions and the shared method card.
  assert.deepEqual(kinds, { job_profile: 92, question: 736, interview_method: 1 });
  assert.equal(documents.length, 829);
  assert.equal(catalogSources.length, 924);
  const sourceIds = new Set(catalogSources.map((source) => source.id));
  assert.ok(documents.every((doc) => doc.source_refs.every((ref) => sourceIds.has(ref))));

  for (const family of new Set(JOBS.map((j) => j.category_id))) {
    const representative = JOBS.find((j) => j.category_id === family)!;
    assert.ok(
      representative.questions.some((q) => q.question_type === 'business_scenario'),
      representative.id,
    );
    const profile = documents.find(
      (doc) => doc.kind === 'job_profile' && doc.id.startsWith(`${representative.id}:`),
    );
    assert.ok(profile);
    assert.equal(profile.text, templateJd(representative));
    assert.ok(profile.bindings.every((b) => b.job === representative.id && b.stages.length === 2));
    const business = documents.filter(
      (doc) =>
        doc.kind === 'question' &&
        doc.bindings.some(
          (b) => b.job === representative.id && b.types.includes('business_scenario'),
        ),
    );
    assert.ok(business.length);
    assert.ok(business.every((doc) => doc.evidence_level === 'platform_authored'));
  }

  const originalQuestions = documents.filter(
    (d) => d.kind === 'question' && d.evidence_level === 'platform_authored',
  );
  assert.equal(originalQuestions.length, 736);
  assert.ok(
    originalQuestions.every((document) =>
      document.bindings.every((binding) => binding.types.length > 0 && binding.goals.length > 0),
    ),
  );

  // Retrieval filtering keeps the business judgement on business scenarios only.
  const typeById = new Map(job.questions.map((q) => [q.id, q.question_type]));
  const business = await structuredInterviewKnowledge.read({
    ...configuration,
    interview_type: 'business_scenario',
  });
  assert.ok(business.questions.length);
  assert.ok(business.questions.every((q) => typeById.get(q.id) === 'business_scenario'));
  const technical = await structuredInterviewKnowledge.read({
    ...configuration,
    interview_type: 'technical_qa',
  });
  assert.ok(technical.questions.length);
  assert.ok(technical.questions.every((q) => typeById.get(q.id) === 'technical'));
  assert.ok(!technical.questions.some((q) => business.questions.some((b) => b.id === q.id)));
  const hr = await structuredInterviewKnowledge.read({ ...configuration, interview_type: 'hr' });
  assert.ok(hr.questions.every((q) => typeById.get(q.id) === 'hr'));

  // The planning role context carries the frozen template JD, including its source refs.
  const role = planningRoleContext({ ...configuration, interview_type: 'business_scenario' });
  assert.deepEqual(role.source_refs, job.source_refs);
  assert.equal(role.job_title, job.title);
  assert.equal(role.description, job.description);
});
