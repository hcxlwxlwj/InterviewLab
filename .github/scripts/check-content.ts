import {
  ALL_JOB_TEMPLATES,
  CONTENT_SOURCES,
  JOB_CATEGORIES,
  JOB_CLASSES,
  LATEST_ROLE_SUPPLEMENTS,
  PUBLIC_INTERVIEW_SUPPLEMENTS,
  ROLE_TAXONOMY,
  frontendReportReference,
  professionalFoundations,
  teacherAgentQuestions,
} from '@interviewlab/backend/content';
import { buildCatalog } from '../../code/backend/src/modules/knowledge/catalog';
import assert from 'node:assert/strict';

/** v3 baseline: 8 top-level categories, 92 job templates, 8 platform-authored questions each. */
const EXPECTED = {
  categories: 8,
  classes: 8,
  jobs: 92,
  questionsPerJob: 8,
  activeQuestions: 736,
  mergedQuestions: 0,
  sources: 924,
  jobMinSources: 2,
  // 检索不到对应公开来源、按标准留空的题目，见 docs/algorithm/content/README.md。
  questionsWithoutSource: 5,
  catalogJobProfiles: 92,
  catalogQuestionDocuments: 736,
  catalogMethodDocuments: 1,
  reviewCycleDays: 90,
} as const;

const SOURCE_KINDS = ['recruitment', 'official_documentation', 'course_feedback', 'public_interview'];
const SOURCE_VERIFICATIONS = ['page_read', 'search_index'];
/** 无对应公开来源的题目，允许 source_refs 为空。 */
const QUESTIONS_WITHOUT_SOURCE = new Set([
  'ai-safety-evaluation-q7',
  'devops-platform-engineering-q4',
  'iot-development-q2',
  'node-fullstack-q5',
  'xr-spatial-computing-q6',
]);

const QUESTION_TYPES = ['technical', 'business_scenario', 'behavioral', 'project', 'hr'] as const;
const INTERVIEW_TYPES = [
  'technical_qa',
  'business_scenario',
  'project_deep_dive',
  'hr',
  'mixed',
] as const;
const COMPETENCIES = [
  'contribution',
  'understanding',
  'verification',
  'tradeoffs',
  'business',
  'collaboration',
  'learning',
  'motivation',
  'availability',
  'expectations',
] as const;
const TYPE_TO_INTERVIEW: Record<
  (typeof QUESTION_TYPES)[number],
  (typeof INTERVIEW_TYPES)[number]
> = {
  technical: 'technical_qa',
  business_scenario: 'business_scenario',
  project: 'project_deep_dive',
  behavioral: 'mixed',
  hr: 'hr',
};
/** Retired v2 layers must stay present as retention stubs but never feed the runtime. */
const LEGACY_JOB_IDS = new Set(['frontend', 'backend', 'algorithm', 'testing', 'ai-product']);

function countBy<T extends string>(items: readonly T[]) {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
  return counts;
}

function assertNoPersonalData(text: string, label: string) {
  assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.[\w.-]+/, `${label} 含邮箱`);
  assert.doesNotMatch(text, /(?<!\d)1[3-9]\d{9}(?!\d)/, `${label} 含手机号`);
  assert.doesNotMatch(text, /(?<!\d)\d{17}[\dXx](?!\d)/, `${label} 含证件号`);
}

export function validateContent() {
  const publishedJobs = ALL_JOB_TEMPLATES.filter((job) => job.status === 'published');
  const categoryIds = new Set(JOB_CATEGORIES.map((category) => category.id));
  const classesById = new Map(ROLE_TAXONOMY.classes.map((jobClass) => [jobClass.id, jobClass]));

  assert.equal(ROLE_TAXONOMY.taxonomy_version, 'role-taxonomy-v3');
  assert.equal(JOB_CATEGORIES.length, EXPECTED.categories);
  assert.equal(categoryIds.size, EXPECTED.categories, '大类ID重复');
  assert.equal(new Set(JOB_CATEGORIES.map((category) => category.title)).size, EXPECTED.categories);
  assert.equal(ROLE_TAXONOMY.classes.length, EXPECTED.classes);
  assert.equal(JOB_CLASSES.length, EXPECTED.classes);
  assert.equal(CONTENT_SOURCES.length, EXPECTED.sources, '外部来源记录数');
  const sourcesById = new Map<string, (typeof CONTENT_SOURCES)[number]>();
  const sourceUrls = new Set<string>();
  for (const source of CONTENT_SOURCES) {
    assert.ok(!sourcesById.has(source.id), `来源 ID 重复 ${source.id}`);
    assert.ok(!sourceUrls.has(source.url), `来源 URL 重复 ${source.url}`);
    sourceUrls.add(source.url);
    sourcesById.set(source.id, source);
    assert.ok(source.title && source.publisher && source.notes, `${source.id} 标题/发布者/说明为空`);
    assert.ok(/^https?:\/\//.test(source.url), `${source.id} URL 非法`);
    assert.ok(SOURCE_KINDS.includes(source.kind), `${source.id} 来源类型非法`);
    assert.ok(SOURCE_VERIFICATIONS.includes(source.verification), `${source.id} 核验方式非法`);
    assert.equal(source.usage, 'reference_only', `${source.id} 用途必须是 reference_only`);
    assert.ok(source.acquired_at && source.reviewed_at, `${source.id} 缺少采集或复核日期`);
  }

  const jobIds = new Set<string>();
  const questionIds = new Set<string>();
  const questionTexts = new Map<string, string>();
  const titles = new Map<string, string>();
  let activeMainQuestions = 0;
  let mergedQuestions = 0;
  let questionsWithoutSource = 0;

  for (const job of ALL_JOB_TEMPLATES) {
    assert.ok(!jobIds.has(job.id), `岗位ID重复 ${job.id}`);
    jobIds.add(job.id);
    assert.ok(!LEGACY_JOB_IDS.has(job.id), `${job.id} 属于旧岗位ID`);
    assert.ok(categoryIds.has(job.category_id), `${job.id} 大类不存在`);
    assert.equal(job.status, 'published', `${job.id} 未发布`);
    assert.ok(!titles.has(job.title), `${job.id} 岗位标题重复`);
    titles.set(job.title, job.id);

    const jobClass = classesById.get(job.primary_class_id ?? '');
    assert.ok(jobClass, `${job.id} 一级大类不存在`);
    assert.equal(jobClass.id, jobClass.direction_id, `${job.id} 大类与方向不一致`);
    assert.equal(job.category_id, jobClass.direction_id, `${job.id} 方向与岗位类不一致`);
    assert.equal(job.role_family_id, job.id, `${job.id} 岗位族应为模板自身`);
    assert.ok(
      jobClass.role_families.some((family) => family.id === job.role_family_id),
      `${job.id} 岗位族不属于一级大类`,
    );

    assert.equal(job.version, 1, `${job.id} 版本号`);
    assert.equal(job.authorship, 'platform_original', `${job.id} 署名方式`);
    assert.ok(job.review_method, `${job.id} 缺少审核方式`);
    assert.ok(Array.isArray(job.scenario_tags) && job.scenario_tags.length, `${job.id} 缺少场景标签`);
    assert.ok(job.topics.length >= 6 && job.topics.length <= 10, `${job.id} 主题数`);
    assert.equal(new Set(job.topics).size, job.topics.length, `${job.id} 主题重复`);
    assert.equal(job.questions.length, EXPECTED.questionsPerJob, `${job.id} 主问题记录数`);
    assert.ok(job.source_refs.length >= EXPECTED.jobMinSources, `${job.id} JD 来源不足`);
    assert.ok(
      job.source_refs.every((ref) => sourcesById.has(ref)),
      `${job.id} JD 来源引用无法解析`,
    );
    assert.ok(
      job.source_refs.some((ref) => sourcesById.get(ref)?.kind === 'recruitment'),
      `${job.id} JD 来源缺少招聘页佐证`,
    );
    assert.deepEqual(job.stages, ['internship', 'campus'], `${job.id} 招聘阶段`);
    assert.equal(job.responsibilities.length, 4, `${job.id} 职责条数`);
    assert.equal(job.requirements.length, 4, `${job.id} 要求条数`);
    assert.equal(job.preferred.length, 2, `${job.id} 加分项条数`);

    const days = (Date.parse(job.review_due_at) - Date.parse(job.reviewed_at)) / 86400000;
    assert.equal(days, EXPECTED.reviewCycleDays, `${job.id} 复核周期`);

    const difficulty = countBy(job.questions.map((question) => question.difficulty));
    assert.equal(difficulty.get('基础'), 3, `${job.id} 基础题数`);
    assert.equal(difficulty.get('进阶'), 4, `${job.id} 进阶题数`);
    assert.equal(difficulty.get('挑战'), 1, `${job.id} 挑战题数`);
    const types = countBy(job.questions.map((question) => question.question_type ?? ''));
    assert.equal(types.get('behavioral'), 1, `${job.id} exactly 1 behavioral question`);
    assert.equal(types.get('project'), 1, `${job.id} exactly 1 project question`);
    assert.equal(types.get('hr'), 1, `${job.id} exactly 1 HR question`);
    const business = types.get('business_scenario') ?? 0;
    assert.ok(business >= 1 && business <= 2, `${job.id} expected 1-2 business scenario questions`);
    const technical = types.get('technical') ?? 0;
    assert.ok(technical >= 3 && technical <= 4, `${job.id} expected 3-4 technical questions`);
    assert.equal(
      QUESTION_TYPES.reduce((sum, type) => sum + (types.get(type) ?? 0), 0),
      job.questions.length,
      `${job.id} 题型分布不完整`,
    );

    const topicsUsed = new Set<string>();
    for (const [index, question] of job.questions.entries()) {
      const label = `${job.id}/${question.id}`;
      assert.ok(!questionIds.has(question.id), `题目ID重复 ${question.id}`);
      questionIds.add(question.id);
      assert.equal(question.id, `${job.id}-q${index + 1}`, `${label} 题目ID编号`);
      assert.ok(job.topics.includes(question.topic), `${label} 主题不在岗位主题中`);
      assert.ok(!topicsUsed.has(question.topic), `${label} 主题重复使用`);
      topicsUsed.add(question.topic);
      assert.ok(!questionTexts.has(question.text), `${label} 题干与 ${questionTexts.get(question.text)} 重复`);
      questionTexts.set(question.text, job.id);
      assert.ok(question.text.length > 8 && question.intent, `${label} 题干或提问目的过短`);
      assert.equal(question.stages.length, 2, `${label} 招聘阶段`);
      assert.equal(question.version, 1, `${label} 题目版本`);
      assert.equal(question.origin, 'platform_authored', `${label} 题目来源`);
      assert.ok(
        question.source_refs.every((ref) => sourcesById.has(ref)),
        `${label} 题目来源引用无法解析`,
      );
      if (!question.source_refs.length) {
        assert.ok(QUESTIONS_WITHOUT_SOURCE.has(question.id), `${label} 题目缺少来源`);
        questionsWithoutSource += 1;
      }
      assert.ok(question.observation_points.length >= 3 && question.observation_points.length <= 4, `${label} 观察要点数`);
      assert.ok(question.follow_ups.length >= 2 && question.follow_ups.length <= 3, `${label} 追问数`);
      assert.ok(question.follow_ups.every(Boolean), `${label} 追问为空`);
      assert.ok(questionTypesIncluded(question.question_type), `${label} 题型非法`);
      assert.ok(question.competencies?.length, `${label} 缺少能力维度`);
      assert.ok(
        question.competencies.every((value) => (COMPETENCIES as readonly string[]).includes(value)),
        `${label} 能力维度非法`,
      );
      assert.ok(
        question.interview_types?.length &&
          question.interview_types.every((value) => (INTERVIEW_TYPES as readonly string[]).includes(value)),
        `${label} 面试类型非法`,
      );
      assert.ok(
        question.interview_types!.includes(TYPE_TO_INTERVIEW[question.question_type!]),
        `${label} 面试类型与题型不匹配`,
      );
      assert.ok(['active', 'merged'].includes(question.status ?? ''), `${label} 题目状态`);
      assert.equal(question.review_action, undefined, `${label} v3 不再携带旧审核动作`);
      if (question.difficulty === '挑战') {
        assert.equal(question.question_type, 'project', `${label} 挑战题应为项目题`);
      }
      if (question.status === 'merged') {
        mergedQuestions += 1;
        continue;
      }
      activeMainQuestions += 1;
      assertNoPersonalData(
        [question.topic, question.text, question.intent, ...question.observation_points, ...question.follow_ups].join(' '),
        label,
      );
    }
    assert.equal(topicsUsed.size, job.questions.length, `${job.id} 主题与题目未一一对应`);
    assertNoPersonalData(
      [job.title, job.subtitle, job.description, job.jd_note, ...job.topics].join(' '),
      job.id,
    );
  }

  assert.equal(publishedJobs.length, EXPECTED.jobs);
  assert.equal(activeMainQuestions, EXPECTED.activeQuestions);
  assert.equal(
    questionsWithoutSource,
    EXPECTED.questionsWithoutSource,
    '无来源题目数量与登记清单不一致',
  );
  assert.equal(mergedQuestions, EXPECTED.mergedQuestions);
  assert.equal(questionIds.size, EXPECTED.activeQuestions);
  assert.equal(questionTexts.size, EXPECTED.activeQuestions);
  assert.equal(
    JOB_CLASSES.reduce((count, jobClass) => count + jobClass.published_count, 0),
    EXPECTED.jobs,
  );
  for (const jobClass of JOB_CLASSES) {
    assert.ok(jobClass.published_count > 0, `${jobClass.id} 无岗位`);
    assert.equal(
      new Set(publishedJobs.filter((job) => job.category_id === jobClass.id).map((job) => job.id)).size,
      jobClass.published_count,
      `${jobClass.id} 岗位族覆盖不一致`,
    );
  }

  const supplements = PUBLIC_INTERVIEW_SUPPLEMENTS;
  assert.equal(supplements.taxonomy_version, 'role-taxonomy-v3');
  assert.equal(supplements.status, 'retired');
  assert.equal(supplements.runtime_enabled, false, '公开面经补充题层必须停用');
  assert.equal(supplements.questions.length, 0);
  assert.equal(supplements.representative_jobs.length, 0);
  assert.equal(LATEST_ROLE_SUPPLEMENTS.taxonomy_version, 'role-taxonomy-v3');
  assert.equal(LATEST_ROLE_SUPPLEMENTS.status, 'retired');
  assert.equal(LATEST_ROLE_SUPPLEMENTS.runtime_enabled, false, '最新岗位候选层必须停用');
  assert.equal(LATEST_ROLE_SUPPLEMENTS.roles.length, 0);
  assert.equal(LATEST_ROLE_SUPPLEMENTS.sources.length, 0);
  assert.equal(teacherAgentQuestions.length, 0, 'v3 不再注入教师题集');
  assert.equal(professionalFoundations.length, 0, 'v3 不再注入专业知识卡层');
  assert.equal(frontendReportReference.cards.length, 0, 'v3 不再注入前端报告参考卡');

  const documents = buildCatalog();
  const kinds = countBy(documents.map((document) => document.kind));
  assert.equal(kinds.get('question'), EXPECTED.catalogQuestionDocuments);
  assert.equal(kinds.get('job_profile'), EXPECTED.catalogJobProfiles);
  assert.equal(kinds.get('interview_method'), EXPECTED.catalogMethodDocuments);
  assert.equal(documents.length, EXPECTED.catalogJobProfiles + EXPECTED.catalogQuestionDocuments + EXPECTED.catalogMethodDocuments);
  assert.equal(kinds.get('professional') ?? 0, 0);
  assert.equal(kinds.get('evaluation_reference') ?? 0, 0);
  for (const document of documents) {
    assert.ok(document.bindings.length, `${document.id} 缺少绑定岗位`);
    assert.ok(
      document.bindings.every((binding) => jobIds.has(binding.job)),
      `${document.id} 绑定到不可用岗位`,
    );
    assert.ok(
      document.source_refs.every((ref) => sourcesById.has(ref)),
      `${document.id} 文档来源引用无法解析`,
    );
  }

  return {
    categories: JOB_CATEGORIES.length,
    classes: JOB_CLASSES.length,
    templates: publishedJobs.length,
    questions: activeMainQuestions,
    merged_questions: mergedQuestions,
    sources: CONTENT_SOURCES.length,
    catalog_documents: documents.length,
  };
}

function questionTypesIncluded(value: string | undefined) {
  return Boolean(value && (QUESTION_TYPES as readonly string[]).includes(value));
}

console.log('内容校验通过', validateContent());
const due = ALL_JOB_TEMPLATES.filter(
  (job) => job.status === 'published' && Date.parse(job.review_due_at) <= Date.now(),
);
console.log(`到期复核 ${due.length} 项`);
for (const job of due) console.log(`${job.id}\t${job.title}\t${job.review_due_at}`);
