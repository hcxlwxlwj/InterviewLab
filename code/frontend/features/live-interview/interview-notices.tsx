import {
  interviewDurationMinutes,
  type Interview,
  type InterviewPreview,
  type InterviewActivityStage,
} from '@interviewlab/core';
import { Button } from '../../components/ui/button';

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
}: {
  view: Interview;
  preview: InterviewPreview | null;
  blocked: boolean;
  onRetry: (fallback: boolean) => void;
}) {
  const waiting = view.turns.at(-1)?.answer_status === 'waiting';
  return (
    <>
      {preview && (
        <div className="message message-interviewer" aria-live="polite">
          <p>{preview.acknowledgement}</p>
          <p>{preview.text}</p>
        </div>
      )}
      {view.generation_status === 'pending' && !preview && (
        <p className="notice" role="status">
          回答已保存，面试官正在结合你的陈述思考…
        </p>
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
