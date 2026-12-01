import type { Interview, InterviewEvaluation } from './live-interview';
import type { VoiceAnalysisReport } from './voice-analysis';
import type { VideoAnalysisReport } from './video-analysis';

export interface FeedbackSource {
  id: string;
  title: string;
  url: string;
  type: 'research' | 'career_guidance' | 'speaking_guidance';
  application: string;
}
export const DELIVERY_FEEDBACK_SOURCES: FeedbackSource[] = [
  {
    id: 'feedback-2007',
    title: 'Hattie & Timperley (2007), The Power of Feedback',
    url: 'https://doi.org/10.3102/003465430298487',
    type: 'research',
    application: '借鉴任务、过程与下一步练习的反馈结构；并非面试评分阈值的验证依据。',
  },
  {
    id: 'pause-toastmasters',
    title: 'Toastmasters: 9 Surprising Ways You Can Benefit From a Pause (2023)',
    url: 'https://www.toastmasters.org/magazine/magazine-issues/2023/aug/power-pauses',
    type: 'speaking_guidance',
    application: '用自然停顿组织思路、减少重复填充音；不要求零语气词。',
  },
  {
    id: 'star-uw',
    title: 'University of Washington: STAR Method of Interviewing',
    url: 'https://careers.uw.edu/resources/star-method-of-interviewing/',
    type: 'career_guidance',
    application: '经历类回答按背景、任务、本人行动和结果组织；技术定义题不强套 STAR。',
  },
  {
    id: 'video-princeton',
    title: 'Princeton: Information for Candidates During Virtual Interviews',
    url: 'https://hr.princeton.edu/information-candidates-during-virtual-interviews',
    type: 'career_guidance',
    application: '视频面试的光线、镜头交流与设备检查建议；不据外貌或姿态推断能力。',
  },
];
export type DeliveryEvidence =
  | { type: 'transcript'; turn_id: string; revision: number; quote: string }
  | { type: 'audio_metric'; turn_id: string; revision: number; metric: string; value: number }
  | { type: 'video_sample'; turn_id: string; sample_id: string; captured_at: string };
export interface DeliveryRecommendation {
  id: string;
  category: 'expression' | 'voice' | 'video';
  title: string;
  observation: string;
  advice: string;
  rewrite: { before: string; after: string } | null;
  practice: string;
  evidence: DeliveryEvidence[];
  source_ids: string[];
}
export interface DeliveryFeedback {
  interview_id: string;
  version: 'delivery-feedback-v1';
  finalized: boolean;
  pending: boolean;
  status: 'collecting' | 'ready' | 'partial' | 'no_evidence';
  coverage: { transcript_turns: number; voice_turns: number; video_samples: number };
  recommendations: DeliveryRecommendation[];
  practice_guides: { title: string; instruction: string; source_ids: string[] }[];
  sources: FeedbackSource[];
  limitations: string[];
}
/** Pure, bounded rules; no model calls or additional media retention. Thresholds are product heuristics. */
export function buildDeliveryFeedback(
  interview: Interview,
  voice?: VoiceAnalysisReport,
  video?: VideoAnalysisReport,
  evaluations: InterviewEvaluation[] = [],
): DeliveryFeedback {
  if (voice?.interview_id !== interview.id) voice = undefined;
  if (video?.interview_id !== interview.id) video = undefined;
  const finalized = ['completed', 'failed'].includes(interview.status);
  const result: DeliveryFeedback = {
    interview_id: interview.id,
    version: 'delivery-feedback-v1',
    finalized,
    pending: finalized && Boolean(voice?.pending || video?.coverage.pending),
    status: finalized ? 'no_evidence' : 'collecting',
    coverage: { transcript_turns: 0, voice_turns: 0, video_samples: 0 },
    recommendations: [],
    practice_guides: [],
    sources: DELIVERY_FEEDBACK_SOURCES,
    limitations: [
      '转写可能省略语气词，未检出不等于没有。',
      '语速与相对音量没有统一的面试合格阈值；建议不计入能力评分。',
      '低频截图只代表采样时刻，不能判断全程注视、注意力或情绪。',
    ],
  };
  if (!finalized) return result;
  const turns = interview.turns.filter(
    (t) => t.answer_status === 'answered' && t.answer_text?.trim(),
  );
  result.coverage.transcript_turns = turns.length;
  result.coverage.voice_turns = voice?.coverage.observed_turns ?? 0;
  result.coverage.video_samples = video?.coverage.succeeded ?? 0;
  for (const turn of turns) {
    const text = turn.answer_text!;
    const excerpt = (position: number) =>
      text.slice(Math.max(0, position - 20), Math.min(text.length, position + 140));
    const fillers = [...text.matchAll(/(?:^|[，。！？；\n])\s*(?:嗯+|呃+)[，、\s]*/g)];
    if (fillers.length >= 3 && !result.recommendations.some((r) => r.id.startsWith('fillers:'))) {
      const before = excerpt(fillers[0].index!);
      result.recommendations.push({
        id: `fillers:${turn.id}`,
        category: 'expression',
        title: '用自然停顿替代连续填充音',
        observation: `此题转写中出现${fillers.length}处句首“嗯/呃”片段，可结合识别准确性复核。`,
        advice: '想词时先停一下，再说下一句完整观点。保留有意义的回应词，不必追求完全没有语气词。',
        rewrite: {
          before,
          after: before.replace(/(^|[，。！？；\n])\s*(?:嗯+|呃+)[，、\s]*/g, '$1'),
        },
        practice:
          '用此题原回答重讲一遍：每次想说“嗯/呃”时先安静停一下，准备好下一句再继续。比较两次表达是否更清楚。',
        evidence: [
          { type: 'transcript', turn_id: turn.id, revision: turn.revision, quote: before },
        ],
        source_ids: ['pause-toastmasters', 'feedback-2007'],
      });
    }
    const connectors = [...text.matchAll(/然后/g)];
    if (
      connectors.length >= 3 &&
      !result.recommendations.some((r) => r.id.startsWith('connectors:'))
    ) {
      const before = excerpt(connectors[0].index!);
      result.recommendations.push({
        id: `connectors:${turn.id}`,
        category: 'expression',
        title: '让连接词体现步骤和因果',
        observation: `此题转写中“然后”出现${connectors.length}次；请检查是否都表示时间顺序。`,
        advice:
          '保留确实表示先后的“然后”。讲原因时可用“因为/因此”，举例时用“例如”，总结时用“最终”；根据原意选词。',
        rewrite: null,
        practice:
          '给原回答每句话标注“步骤、原因、例子、结果”，再按标注选择连接词。不要为了换词而改变事实。',
        evidence: [
          { type: 'transcript', turn_id: turn.id, revision: turn.revision, quote: before },
        ],
        source_ids: ['feedback-2007', 'star-uw'],
      });
    }
    // Reuse only existing version-matched, verbatim evidence from content analysis.
    const evaluation = evaluations.find(
      (e) => e.turn_id === turn.id && e.revision === turn.revision,
    );
    const gap = evaluation?.gaps.find((g) =>
      g.evidence_refs.some(
        (e) =>
          e.turn_id === turn.id &&
          e.revision === turn.revision &&
          Boolean(e.quote) &&
          text.includes(e.quote),
      ),
    );
    if (
      gap &&
      evaluation?.retry_goal &&
      !result.recommendations.some((r) => r.id.startsWith('content:'))
    ) {
      const ref = gap.evidence_refs.find(
        (e) =>
          e.turn_id === turn.id &&
          e.revision === turn.revision &&
          e.quote &&
          text.includes(e.quote),
      )!;
      result.recommendations.push({
        id: `content:${turn.id}`,
        category: 'expression',
        title: '把此题的改进点练成完整回答',
        observation: gap.text,
        advice: evaluation.retry_goal,
        rewrite: null,
        practice:
          '保留原回答事实，围绕这条改进目标重答此题。涉及没有验证的数据时，如实说明尚未测量。',
        evidence: [
          { type: 'transcript', turn_id: turn.id, revision: turn.revision, quote: ref.quote },
        ],
        source_ids: ['feedback-2007'],
      });
    }
  }
  const currentVoiceTurns = voice?.turns.filter((v) =>
    turns.some(
      (t) => t.id === v.turn_id && t.revision === v.answer_revision && t.input_mode === 'voice',
    ),
  );
  const measured = currentVoiceTurns?.find(
    (t) => t.status === 'complete' && t.metrics && t.metrics.pause_count > 0,
  );
  if (measured?.metrics) {
    result.recommendations.push({
      id: `pauses:${measured.turn_id}`,
      category: 'voice',
      title: '把停顿安排在完整观点之间',
      observation: `此题已采集片段中有${measured.metrics.pause_count}次至少0.8秒的内部静音，共${(measured.metrics.pause_duration_ms / 1000).toFixed(1)}秒；这不直接代表停顿不当。`,
      advice:
        '先说一句结论，停顿后解释依据；列举多个要点时在要点之间换气，避免为追求流畅而一口气说完。',
      rewrite: null,
      practice: '用“我的结论是……／原因有两点……／举个例子……”重讲本题，在斜线处自然停顿，比较听感。',
      evidence: [
        {
          type: 'audio_metric',
          turn_id: measured.turn_id,
          revision: measured.answer_revision,
          metric: 'pause_count',
          value: measured.metrics.pause_count,
        },
      ],
      source_ids: ['pause-toastmasters'],
    });
  }
  const clipped = currentVoiceTurns?.find(
    (t) =>
      t.status === 'complete' &&
      t.metrics &&
      (t.metrics.clipping_ratio ?? 0) >= 0.01 &&
      t.metrics.speaking_duration_ms >= 1000,
  );
  if (clipped?.metrics)
    result.recommendations.push({
      id: `clipping:${clipped.turn_id}`,
      category: 'voice',
      title: '先检查麦克风是否失真',
      observation: `此题发声样本中接近数字满幅的比例为${((clipped.metrics.clipping_ratio ?? 0) * 100).toFixed(1)}%，建议做设备复核。`,
      advice:
        '先降低输入增益或拉开麦克风距离，录一小段检查声音是否清楚；不要仅根据音量数字判断说话能力。',
      rewrite: null,
      practice: '用同一句话分别以当前和调整后的设置试说，请自己或同伴确认是否存在破音。',
      evidence: [
        {
          type: 'audio_metric',
          turn_id: clipped.turn_id,
          revision: clipped.answer_revision,
          metric: 'clipping_ratio',
          value: clipped.metrics.clipping_ratio!,
        },
      ],
      source_ids: ['video-princeton'],
    });
  // Frames are captured while the current answer is still in `waiting` state, so
  // video evidence must survive a missing/unsent transcript. Only require that
  // the reference belongs to a real turn of this interview.
  const turnIds = new Set(interview.turns.map((t) => t.id));
  const samples = video?.finalized
    ? video.samples.filter(
        (s) => s.status === 'succeeded' && s.observation && turnIds.has(s.turn_id),
      )
    : [];
  const videoRules = [
    {
      code: 'head_down',
      title: '调整镜头位置，练习自然抬头交流',
      match: (s: (typeof samples)[number]) =>
        s.observation?.quality === 'usable' && s.observation.head_direction === 'down',
      advice:
        '将镜头放到眼睛附近高度，把提纲放在镜头附近。说结论和总结时自然抬头看向镜头，听题时可以看屏幕，无需全程盯镜头。',
      practice: '对着镜头回答同一道题，只保留关键词提纲；练习在开头和收尾看向镜头。',
    },
    {
      code: 'dark',
      title: '调整面部光线',
      match: (s: (typeof samples)[number]) => s.observation?.quality === 'dark',
      advice: '把主要光源放在面前，避免明亮窗户位于身后；先在预览中确认面部清晰。',
      practice: '调整前后各预览一次，比较脸部是否清晰、是否有明显背光。',
    },
    {
      code: 'framing',
      title: '调整距离与构图，让头部和上半身完整入镜',
      match: (s: (typeof samples)[number]) =>
        s.observation?.quality === 'usable' &&
        ['off_center', 'too_close', 'too_far'].includes(s.observation.framing),
      advice: '移动摄像头或座位，给头顶留出空间，让头部和上半身稳定出现在画面中。',
      practice: '用正常坐姿试说一小段，检查自然动作时是否仍在画面内。',
    },
  ];
  for (const rule of videoRules) {
    const matches = samples.filter(rule.match);
    if (!matches.length) continue;
    result.recommendations.push({
      id: `video:${rule.code}`,
      category: 'video',
      title: rule.title,
      observation: `${samples.length}张成功分析的截图中，${matches.length}张出现${rule.code === 'head_down' ? '头部朝下' : rule.code === 'dark' ? '光线偏暗' : '构图需要调整'}；仅代表这些采样时刻。`,
      advice: rule.advice,
      rewrite: null,
      practice: rule.practice,
      evidence: matches.map((s) => ({
        type: 'video_sample',
        turn_id: s.turn_id,
        sample_id: s.sample_id,
        captured_at: s.captured_at,
      })),
      source_ids: ['video-princeton'],
    });
  }
  result.practice_guides = [
    {
      title: '经历类问题的结构练习',
      instruction:
        '选择一道经历题，按背景、任务、本人行动、结果讲清楚。没有测量过的结果如实说明，不编造数字；不需要把技术定义题套进此结构。',
      source_ids: ['star-uw'],
    },
  ];
  if (interview.configuration.interaction_mode !== 'text_fallback')
    result.practice_guides.push({
      title: '表达节奏练习',
      instruction:
        '先组织下一句再开口，在观点之间自然停顿。此为通用练习，不表示本场语速或停顿存在问题。',
      source_ids: ['pause-toastmasters'],
    });
  result.status = turns.length || samples.length ? 'ready' : 'no_evidence';
  if (voice?.status === 'partial' || (video?.coverage.failed ?? 0) > 0 || result.pending)
    result.status = 'partial';
  return result;
}
