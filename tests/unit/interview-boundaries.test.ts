import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INTERVIEW_DURATIONS,
  INTERVIEW_MAX_ANSWER,
  canSuggestInterviewFinish,
  evidenceMatches,
  interviewConversationHistory,
  interviewDeadline,
  interviewDurationMinutes,
  interviewOpening,
  mainQuestionLimit,
  nextQuestionPosition,
  type Interview,
  type InterviewTurn,
} from '@interviewlab/core';

const config = {
  job: 'web-frontend',
  career_stage: 'internship',
  interview_type: 'technical_qa',
  difficulty: '基础',
  duration_minutes: 10 as const,
  interviewer_style: '标准',
  interaction_mode: 'text_fallback',
} as const;

const turn = (
  index: number,
  answer = '已作答',
  status: InterviewTurn['answer_status'] = 'answered',
): InterviewTurn => ({
  id: `t-${index}`,
  text: `问题 ${index}`,
  answer_text: answer,
  topic: '经历',
  purpose: '了解本人行动',
  main_question_index: index,
  follow_up_index: 0,
  answer_status: status,
  knowledge_question_id: null,
  source_refs: [],
  evidence_refs: [],
  generation_id: 'test',
  presented_at: null,
  revision: 1,
  input_mode: 'text_fallback',
  answered_at: null,
});

const interview = (overrides: Partial<Interview> = {}): Interview => ({
  id: 'boundaries-test',
  configuration: config,
  owner_id: 'owner',
  status: 'running',
  turns: [],
  started_at: new Date().toISOString(),
  target_at: null,
  ...overrides,
} as Interview);

// ---- UT-POL-01 / 03：时长档位等价类 ----
test('UT-POL-01 v3 duration options are exactly 10/20/30 minutes', () => {
  assert.deepEqual([...INTERVIEW_DURATIONS], [10, 20, 30]);
});

// ---- UT-POL-05：主问题上限边界值（下边界-1 / 边界 / 边界+1）----
test('UT-POL-05 mainQuestionLimit boundaries at 10 and 20 minutes', () => {
  assert.equal(mainQuestionLimit(), 10);
  assert.equal(mainQuestionLimit(10), 10);
  assert.equal(mainQuestionLimit(11), 14); // 上边界+1 进入下一档
  assert.equal(mainQuestionLimit(20), 14);
  assert.equal(mainQuestionLimit(21), 18);
  assert.equal(mainQuestionLimit(30), 18);
  assert.equal(mainQuestionLimit(5), 10); // 历史档位仍按 10 题
});

// 文档 UT-POL-02：5 分钟历史配置的时长解析
test('UT-POL-02 legacy 5-minute configuration resolves to 6-question budget', () => {
  const legacy = interview({ configuration: { ...config, duration_minutes: 5 } });
  assert.equal(interviewDurationMinutes(legacy), 5);
  assert.equal(mainQuestionLimit(interviewDurationMinutes(legacy)), 10);
  // 历史配置的硬上限依 interviewDeadline 的 10 分钟下限 → (10+2) 分钟
  const started = '2026-01-01T00:00:00.000Z';
  assert.equal(interviewDeadline(started, 5) - Date.parse(started), 12 * 60000);
});

// ---- UT-POL-06：硬上限 = 时长 + 2 分钟，含下限保护 ----
test('UT-POL-06 interview deadline is duration plus two minutes with a 10-minute floor', () => {
  const started = Date.parse('2026-06-01T09:00:00.000Z');
  for (const minutes of [10, 20, 30]) {
    assert.equal(
      interviewDeadline(new Date(started).toISOString(), minutes),
      started + (minutes + 2) * 60000,
    );
  }
  // 边界值：低于下限一律按 10 分钟 + 2
  assert.equal(interviewDeadline(new Date(started).toISOString(), 3), started + 12 * 60000);
  assert.equal(interviewDeadline(new Date(started).toISOString(), 0), started + 12 * 60000);
});

// ---- 时长延长：extension_minutes 累加（文档 UT-POL 补充）----
test('interviewDurationMinutes includes extension and defaults to base duration', () => {
  assert.equal(interviewDurationMinutes(interview()), 10);
  assert.equal(interviewDurationMinutes(interview({ extension_minutes: 5 })), 15);
  assert.equal(interviewDurationMinutes(interview({ extension_minutes: 0 })), 10);
});

// ---- 收尾建议的三条触发路径（文档 UT-POL-07 具体化）----
test('canSuggestInterviewFinish triggers on three answer count / budget / target-time paths', () => {
  // 路径 1：已回答题数 ≥ 3
  assert.equal(canSuggestInterviewFinish(interview({ turns: [turn(1), turn(2), turn(3)] })), true);
  assert.equal(canSuggestInterviewFinish(interview({ turns: [turn(1), turn(2)] })), false);

  // 路径 2：题量预算耗尽（把位置推到上限之上）
  const atLimit = interview({ turns: [turn(10)] });
  assert.equal(nextQuestionPosition(atLimit.turns, false, 10), null);
  assert.equal(canSuggestInterviewFinish(atLimit), true);

  // 路径 3：已到达目标时间
  const expired = interview({ target_at: new Date(Date.now() - 60000).toISOString() });
  assert.equal(canSuggestInterviewFinish(expired), true);
  const future = interview({ target_at: new Date(Date.now() + 600000).toISOString() });
  assert.equal(canSuggestInterviewFinish(future), false);
});

// ---- 追问上限：每题最多 2 次（文档 UT-POL-05 补充）----
test('nextQuestionPosition caps follow-ups at two and requires an answered turn', () => {
  const answered = turn(1, '答', 'answered');
  assert.deepEqual(nextQuestionPosition([answered], true, 10), {
    main_question_index: 1,
    follow_up_index: 1,
  });
  const oneFollow = { ...answered, follow_up_index: 1 };
  assert.deepEqual(nextQuestionPosition([oneFollow], true, 10), {
    main_question_index: 1,
    follow_up_index: 2,
  });
  const twoFollows = { ...answered, follow_up_index: 2 };
  assert.deepEqual(nextQuestionPosition([twoFollows], true, 10), {
    main_question_index: 2,
    follow_up_index: 0,
  });
  // 未作答的题不能追问
  const notAnswered = turn(1, '', 'waiting');
  assert.deepEqual(nextQuestionPosition([notAnswered], true, 10), {
    main_question_index: 2,
    follow_up_index: 0,
  });
});

// ---- 答案截断边界值（UT-POL 补充 / 文档 §2.6）----
test('interviewConversationHistory truncates old answers at 800 and recent answers at 4000', () => {
  const long = '字'.repeat(INTERVIEW_MAX_ANSWER + 500); // 4500 字
  const turns = Array.from({ length: 6 }, (_, i) => turn(i + 1, long));
  const result = interviewConversationHistory(turns);

  // 首题保留：上限 4000
  assert.equal(result[0].answer_text?.length, INTERVIEW_MAX_ANSWER);
  assert.equal(result[0].answer_truncated, true);
  // 中间题（index 1、2）：上限 800
  assert.equal(result[1].answer_text?.length, 800);
  assert.equal(result[1].answer_truncated, true);
  assert.equal(result[2].answer_text?.length, 800);
  // 最近三题（index 3、4、5）：上限 4000
  for (const i of [3, 4, 5]) {
    assert.equal(result[i].answer_text?.length, INTERVIEW_MAX_ANSWER);
    assert.equal(result[i].answer_truncated, true);
  }
  // 恰好边界：800 字不被判为截断
  const exact = interviewConversationHistory([turn(1, '字'.repeat(800))]);
  assert.equal(exact[0].answer_truncated, false);
});

// ---- 证据引用的版本 + 原文一致性（UT-SCR-04 具体化）----
test('evidenceMatches requires matching turn id, revision, answered status and verbatim quote', () => {
  const answered = turn(1, '我负责缓存模块，用 Redis 提升性能。');
  assert.equal(
    evidenceMatches(
      { turn_id: 't-1', revision: 1, quote: '用 Redis 提升性能' },
      [answered],
    ),
    true,
  );
  // 版本不匹配
  assert.equal(
    evidenceMatches(
      { turn_id: 't-1', revision: 2, quote: '用 Redis 提升性能' },
      [answered],
    ),
    false,
  );
  // 引文非原句（虚构引用）
  assert.equal(
    evidenceMatches(
      { turn_id: 't-1', revision: 1, quote: '我把性能提升了 10 倍' },
      [answered],
    ),
    false,
  );
  // 空引文
  assert.equal(
    evidenceMatches(
      { turn_id: 't-1', revision: 1, quote: '   ' },
      [answered],
    ),
    false,
  );
});

// ---- 开场问题不泄露答案 / 不实时评分（A1 / A4 边界）----
test('interviewOpening uses half-minute for legacy config and never reveals scoring', () => {
  const five = interviewOpening('前端', { ...config, duration_minutes: 5 });
  const normal = interviewOpening('前端', config);
  assert.match(five.text, /半分钟/);
  assert.match(normal.text, /一分钟/);
  for (const q of [five, normal]) {
    assert.equal(q.stage, 'introduction');
    assert.doesNotMatch(q.text, /分数|评分|录用|参考答案/);
  }
});
