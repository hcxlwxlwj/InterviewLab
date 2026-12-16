import { useEffect, useState } from 'react';
import { CircleAlert, ShieldCheck, ShieldOff } from 'lucide-react';
import {
  containsMaskedNumber,
  conversationPolicy,
  mentionsCompensation,
  questionTopic,
  interviewDurationMinutes,
  type Interview,
  type InterviewPreview,
  type InterviewActivityStage,
} from '@interviewlab/core';
import { Button } from '../../components/ui/button';

export function AnswerNotice({
  view,
  draft,
  limit,
  voice,
}: {
  view: Interview;
  draft: string;
  limit: string | null;
  voice: boolean;
}) {
  const current = view.turns.at(-1);
  const waiting = current?.answer_status === 'waiting';
  const previous = waiting ? view.turns.at(-2) : current;
  const boundary =
    previous?.answer_status === 'answered'
      ? conversationPolicy(view).boundaries.find((b) => b.question_id === previous.id)
      : undefined;
  const salary =
    (waiting && questionTopic(current) === 'expectations') || mentionsCompensation(draft);
  const masked = containsMaskedNumber(draft);
  const noSource =
    waiting &&
    current.stage === 'technical' &&
    current.follow_up_index > 0 &&
    !current.knowledge_question_id &&
    !current.source_refs.length;
  if (!limit && !masked && !boundary && !salary && !noSource) return null;
  return (
    <div className="answer-notices" role="status">
      {limit && (
        <p className="answer-restricted">
          <ShieldOff size={17} aria-hidden="true" />
          <span>
            <strong>未提交</strong> {limit}
            {voice ? '请直接说出自己的思路。' : '请改写为自己的思路，或清空后跳过本题。'}
          </span>
        </p>
      )}
      {masked && (
        <p className="answer-protected">
          <ShieldCheck size={17} aria-hidden="true" />
          <span>
            <strong>已遮盖敏感号码</strong> 回答将按遮盖后的文字保存。请勿提供真实手机号或身份证号。
          </span>
        </p>
      )}
      {boundary && (
        <p className="answer-protected">
          <ShieldCheck size={17} aria-hidden="true" />
          <span>
            {boundary.scope === 'topic' ? '已按你的意愿跳过该话题。' : '已按你的意愿跳过这个问题。'}
          </span>
        </p>
      )}
      {salary && !limit && boundary?.topic !== 'expectations' && (
        <p className="answer-sensitive">
          <CircleAlert size={17} aria-hidden="true" />
          <span>
            <strong>薪酬话题</strong>{' '}
            模拟练习无需透露真实薪资。可以给出假设范围，或说明“不方便透露”。
          </span>
        </p>
      )}
      {noSource && !limit && !salary && (
        <p>这次追问未附知识来源。可以结合经历作答，也可以说明不确定的地方。</p>
      )}
    </div>
  );
}

type ProgressNoticeProps = {
  view: Interview;
  targetReached: boolean;
  activityStage?: InterviewActivityStage | null;
  canExtend: boolean;
  onExtend: () => void;
  onFinish: () => void;
};

export function InterviewProgressNotice({
  view,
  targetReached,
  activityStage,
  canExtend,
  onExtend,
  onFinish,
}: ProgressNoticeProps) {
  return (
    <>
      {view.participation && (
        <p className="notice" role="status">
          {view.participation.message}
        </p>
      )}
      {view.retry_goal && <p className="notice">单题重练目标：{view.retry_goal}</p>}
      {targetReached && (
        <InterviewTimeDecision
          view={view}
          activityStage={activityStage}
          canExtend={canExtend}
          onExtend={onExtend}
          onFinish={onFinish}
        />
      )}
    </>
  );
}

function InterviewTimeDecision({
  view,
  activityStage,
  canExtend,
  onExtend,
  onFinish,
}: Pick<ProgressNoticeProps, 'view' | 'activityStage' | 'canExtend' | 'onExtend' | 'onFinish'>) {
  const stateMessage =
    activityStage === 'question_speaking'
      ? '请先听完当前问题，再完成这题。'
      : activityStage === 'answering'
        ? '请把当前回答讲完，提交后面试官会结束交流。'
        : activityStage === 'thinking' || activityStage === 'answer_complete'
          ? '面试官正在收尾，请稍候。'
          : '你仍可以完成当前问题，提交后面试官会结束交流。';
  return (
    <div className="notice" role="status">
      <span>
        已到设定的 {interviewDurationMinutes(view)} 分钟。{stateMessage}
      </span>
      <button className="text-link" disabled={!canExtend} onClick={onExtend}>
        继续 5 分钟
      </button>
      <button className="text-link" disabled={!canExtend} onClick={onFinish}>
        结束并查看报告
      </button>
      <span>
        当前提问或回答会获得适当收尾时间，本场总时长最多{' '}
        {Math.max(10, interviewDurationMinutes(view)) + 5} 分钟。
      </span>
    </div>
  );
}

export function InterviewGenerationNotice({
  view,
  preview,
  blocked,
  onRetry,
  onPause,
}: {
  view: Interview;
  preview: InterviewPreview | null;
  blocked: boolean;
  onRetry: (fallback: boolean) => void;
  onPause?: () => void;
}) {
  const waiting = view.turns.at(-1)?.answer_status === 'waiting';
  const pending = view.generation_status === 'pending';
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setSlow(true), 5000);
    return () => clearTimeout(timer);
  }, [pending]);
  return (
    <>
      {preview && (
        <div className="message message-interviewer" aria-live="polite">
          <p>{preview.acknowledgement}</p>
          <p>{preview.text}</p>
        </div>
      )}
      {pending && !preview && !slow && (
        <p className="notice" role="status">
          {waiting
            ? '面试官正在澄清题意…'
            : view.turns.at(-1)?.answer_status === 'answered'
              ? '回答已保存，面试官正在结合你的陈述思考…'
              : '面试官正在准备问题…'}
        </p>
      )}
      {pending && slow && (
        <div className="notice" role="status">
          <span>仍在处理，暂停可停止本次生成。暂停期间计时继续。</span>
          {onPause && (
            <Button size="sm" variant="outline" disabled={blocked} onClick={onPause}>
              暂停生成
            </Button>
          )}
        </div>
      )}
      {view.status === 'paused' && !waiting && onPause && (
        <div className="notice">
          <Button size="sm" variant="outline" disabled={blocked} onClick={onPause}>
            继续并重新生成问题
          </Button>
        </div>
      )}
      {view.generation_status === 'failed' && (
        <div className="notice" role="status">
          <span>生成暂时失败，已保存的回答仍保留。</span>
          <Button size="sm" disabled={blocked} onClick={() => onRetry(false)}>
            重试生成
          </Button>
          <Button size="sm" variant="outline" disabled={blocked} onClick={() => onRetry(true)}>
            {waiting ? '保留原题继续作答' : '使用通用流程题继续'}
          </Button>
        </div>
      )}
    </>
  );
}
