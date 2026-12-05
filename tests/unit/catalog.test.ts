import {
  CONTENT_SOURCES,
  JOB_CATEGORIES,
  JOB_CLASSES,
  JOBS,
  LATEST_ROLE_SUPPLEMENTS,
  PUBLIC_INTERVIEW_SUPPLEMENTS,
  ROLE_TAXONOMY,
  frontendReportReference,
  getJob,
  localKnowledgeRetriever,
  professionalFoundations,
  searchJobs,
  teacherAgentQuestions,
} from '@interviewlab/backend/content';
import {
  createJobCatalog,
  knowledgeEntries,
  questionInterviewTypes,
  type JobTemplate,
  type KnowledgeQuestion,
} from '@interviewlab/core';
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCatalog, catalogManifest } from '../../code/backend/src/modules/knowledge/catalog';
import { structuredInterviewKnowledge } from '../../code/backend/src/modules/interviews/agent/knowledge/index';

const CATALOG_DOCUMENTS = 92 + 736 + 1;
const SOURCE_RECORDS = 924;
/** 检索不到对应公开来源、按采集标准留空的题目。 */
const QUESTIONS_WITHOUT_SOURCE = new Set([
  'ai-safety-evaluation-q7',
  'devops-platform-engineering-q4',
  'iot-development-q2',
  'node-fullstack-q5',
  'xr-spatial-computing-q6',
]);

test('the published v3 catalog holds 92 templates with 8 questions each', () => {
  const questions = JOBS.flatMap((job) => job.questions);
  assert.equal(JOB_CATEGORIES.length, 8);
  assert.equal(JOBS.length, 92);
  assert.equal(JOB_CLASSES.length, 8);
  assert.equal(ROLE_TAXONOMY.classes.length, 8);
  assert.equal(ROLE_TAXONOMY.taxonomy_version, 'role-taxonomy-v3');
  assert.equal(JOB_CLASSES.reduce((count, jobClass) => count + jobClass.published_count, 0), 92);
  assert.equal(CONTENT_SOURCES.length, SOURCE_RECORDS);
  assert.equal(new Set(CONTENT_SOURCES.map((source) => source.id)).size, SOURCE_RECORDS);
  assert.equal(new Set(CONTENT_SOURCES.map((source) => source.url)).size, SOURCE_RECORDS);
  assert.equal(questions.length, 736);
  assert.equal(new Set(questions.map((question) => question.id)).size, 736);
  assert.equal(new Set(questions.map((question) => question.text)).size, 736);

  for (const job of JOBS) {
    assert.equal(job.status, 'published');
    assert.equal(job.version, 1);
    assert.equal(job.category_id, job.primary_class_id);
    assert.equal(job.role_family_id, job.id);
    assert.ok(job.scenario_tags?.length);
    assert.equal(job.questions.length, 8);
    assert.ok(job.source_refs.length >= 2, `${job.id} JD 来源不足`);
    assert.ok(
      job.questions.every(
        (question) =>
          question.origin === 'platform_authored' &&
          question.status === 'active' &&
          question.question_type &&
          question.competencies?.length &&
          question.interview_types?.length &&
          question.source_refs.length > 0 || QUESTIONS_WITHOUT_SOURCE.has(question.id),
      ),
    );
  }
});

test('retired v2 knowledge layers stay out of the runtime', () => {
  assert.equal(PUBLIC_INTERVIEW_SUPPLEMENTS.runtime_enabled, false);
  assert.equal(PUBLIC_INTERVIEW_SUPPLEMENTS.questions.length, 0);
  assert.equal(LATEST_ROLE_SUPPLEMENTS.runtime_enabled, false);
  assert.equal(LATEST_ROLE_SUPPLEMENTS.roles.length, 0);
  assert.equal(teacherAgentQuestions.length, 0);
  assert.equal(professionalFoundations.length, 0);
  assert.equal(frontendReportReference.cards.length, 0);
  const documents = buildCatalog();
  const kinds = new Map<string, number>();
  for (const document of documents) kinds.set(document.kind, (kinds.get(document.kind) ?? 0) + 1);
  assert.equal(kinds.get('job_profile'), 92);
  assert.equal(kinds.get('question'), 736);
  assert.equal(kinds.get('interview_method'), 1);
  assert.equal(documents.length, CATALOG_DOCUMENTS);
  assert.equal(kinds.has('professional'), false);
  assert.equal(kinds.has('evaluation_reference'), false);
  const sourceIds = new Set(CONTENT_SOURCES.map((source) => source.id));
  assert.ok(
    documents.every((document) => document.source_refs.every((ref) => sourceIds.has(ref))),
    '知识文档存在无法解析的来源引用',
  );
  assert.equal(
    JOBS.flatMap((job) => job.questions).filter((question) => question.source_refs.length).length,
    736 - QUESTIONS_WITHOUT_SOURCE.size,
  );
  assert.ok(documents.every((document) => document.bindings.length > 0));
});

test('catalog manifest lineages every published template and its question ids', () => {
  const documents = buildCatalog();
  const manifest = catalogManifest(documents);
  assert.equal(manifest.jobs, 92);
  assert.equal(manifest.questions, 736);
  assert.equal(manifest.documents, CATALOG_DOCUMENTS);
  assert.equal(manifest.lineage.length, 92);
  assert.equal(manifest.sources.length, SOURCE_RECORDS);
  assert.equal(manifest.coverage.length, 8);
  for (const entry of manifest.coverage) {
    assert.ok(JOB_CATEGORIES.some((category) => category.id === entry.family));
    assert.ok(entry.jobs > 0);
    assert.equal(new Set(entry.templates).size, entry.jobs);
  }
});

test('primary-class filtering composes with category and stage filtering', () => {
  const classes = searchJobs({ primary_class: 'frontend-client' });
  assert.ok(classes.length > 0);
  assert.ok(classes.every((job) => job.primary_class_id === 'frontend-client'));
  const first = classes[0];
  const combined = searchJobs({
    primary_class: first.primary_class_id,
    category: first.category_id,
    stage: first.stages[0],
  });
  assert.ok(combined.length > 0);
  assert.ok(
    combined.every(
      (job) =>
        job.primary_class_id === first.primary_class_id &&
        job.category_id === first.category_id &&
        job.stages.includes(first.stages[0]),
    ),
  );
  assert.equal(searchJobs({ primary_class: 'unknown-class' }).length, 0);
});

test('v3 resolves templates by id and slug, and rejects legacy ids', () => {
  for (const legacy of ['frontend', 'backend', 'java-backend', 'machine-learning', 'ai-product', 'llm-app']) {
    assert.equal(getJob(legacy), undefined, `${legacy} 应已从 v3 目录移除`);
  }
  assert.equal(getJob('unknown'), undefined);
  const job = getJob('web-frontend')!;
  assert.equal(getJob(job.slug)?.id, job.id);
});

test('merged questions stay out of outlines, documents and retrieval', async () => {
  const source = getJob('web-frontend')!;
  const merged = { ...source.questions[2], status: 'merged' as const, merged_into: source.questions[0].id };
  const job = { ...source, questions: [source.questions[0], source.questions[1], merged] } as JobTemplate;
  const catalog = createJobCatalog([job], [], []);
  assert.ok(!knowledgeEntries(job).some((entry) => entry.id === `${merged.id}-outline-v${job.version}`));
  const retrieved = await catalog.localKnowledgeRetriever.retrieve({ job_id: job.id });
  assert.ok(!retrieved.items.some((item) => item.id === merged.id));
  assert.ok(retrieved.items.some((item) => item.id === source.questions[0].id));
});

test('structured interview knowledge orders the template questions by difficulty', async () => {
  const knowledge = await structuredInterviewKnowledge.read({
    job: 'web-frontend',
    career_stage: 'internship',
    interview_type: 'mixed',
    difficulty: '基础',
    duration_minutes: 10,
    interviewer_style: '标准',
    interaction_mode: 'text_fallback',
  });
  assert.equal(knowledge.content_version, 'web-frontend:1');
  assert.equal(knowledge.questions.length, 8);
  assert.ok(knowledge.questions.every((item) => item.id.startsWith('web-frontend-q')));
  assert.deepEqual(
    knowledge.questions.map((item) => item.difficulty),
    ['基础', '基础', '基础', '进阶', '进阶', '进阶', '进阶', '挑战'],
  );
  assert.deepEqual(
    knowledge.sources.map((source) => source.id),
    getJob('web-frontend')!.source_refs,
  );
  assert.equal(knowledge.missing_reason, null);
});

test('structured interview knowledge keeps the interview-type filter', async () => {
  const job = getJob('web-frontend')!;
  const expected = job.questions.filter((question) =>
    questionInterviewTypes(question).includes('technical_qa'),
  );
  const technical = await structuredInterviewKnowledge.read({
    job: job.id,
    career_stage: 'internship',
    interview_type: 'technical_qa',
    difficulty: '基础',
    duration_minutes: 10,
    interviewer_style: '标准',
    interaction_mode: 'text_fallback',
  });
  assert.deepEqual(
    technical.questions.map((item) => item.id),
    expected.map((item) => item.id),
  );
  assert.ok(
    technical.questions.every((item) =>
      questionInterviewTypes(item as KnowledgeQuestion).includes('technical_qa'),
    ),
  );
});

test('structured retrieval filters role, stage, topic and difficulty without mixing roles', async () => {
  const job = getJob('data-analysis')!;
  const all = await localKnowledgeRetriever.retrieve({ job_id: job.id });
  assert.equal(all.items.length, 8);
  assert.equal(all.template_id, job.id);
  assert.equal(all.supplemental_questions.length, 0);
  const byTopic = await localKnowledgeRetriever.retrieve({ job_id: job.id, topic: job.topics[0] });
  assert.equal(byTopic.items.length, 1);
  assert.equal(byTopic.items[0].topic, job.topics[0]);
  const byDifficulty = await localKnowledgeRetriever.retrieve({
    job_id: job.id,
    difficulty: '挑战',
  });
  assert.equal(byDifficulty.items.length, 1);
  assert.equal(byDifficulty.items[0].question_type, 'project');
  await assert.rejects(() => localKnowledgeRetriever.retrieve({ job_id: 'retired-or-unknown' }));
  assert.ok(searchJobs({ search: job.title }).some((item) => item.id === job.id));
});

test('retirement excludes a role from new catalog lookup and structured retrieval', async () => {
  const job = getJob('data-analysis')!;
  try {
    job.status = 'retired';
    assert.equal(getJob(job.id), undefined);
    assert.equal(searchJobs({ search: job.title }).length, 0);
    await assert.rejects(() => localKnowledgeRetriever.retrieve({ job_id: job.id }));
    await assert.rejects(() =>
      structuredInterviewKnowledge.read({
        job: job.id,
        career_stage: 'internship',
        interview_type: 'mixed',
        difficulty: '基础',
        duration_minutes: 10,
        interviewer_style: '标准',
        interaction_mode: 'text_fallback',
      }),
    );
  } finally {
    job.status = 'published';
  }
});
