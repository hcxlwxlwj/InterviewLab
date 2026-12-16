'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  INTERVIEW_MAX_ANSWER,
  interviewDurationMinutes,
  maskSensitiveAnswer,
  interviewRequestLimit,
  type Interview,
} from '@interviewlab/core';
import { useRouter } from 'next/navigation';
import { interviewsApi } from '../../lib/api/interviews';
import { useSession } from '../../components/session-provider';
import { clearInterviewSessionStorage } from '../../lib/interview-storage';
import { Brand, Header, Loading, Modal } from '../../components/shared';
import { CommandNotice, ErrorNotice, SessionGate, useLiveCommand, useLiveResource } from './common';

import { useInterviewStream } from './stream';
import { InterviewWorkspace } from '../../components/interview-workspace';
import { Button } from '../../components/ui/button';
import { useInterviewFlow } from './flow-provider';
import { PreparationScreen } from './preparation';
import { TransitionScreen } from './transition-screen';
import { VoiceControls, VoiceDraftRecovery } from './voice/controls';
import { VideoInterviewWorkspace } from '../video-interview/room';
import { useQuestionPresentation } from './use-question-presentation';
import {
  interviewPresentation,
  answerReceipt,
  answerWasSaved,
  clearSubmittedDraft,
  type AnswerReceipt,
} from './interview-presentation';
import {
  AnswerNotice,
  InterviewProgressNotice,
  InterviewGenerationNotice,
} from './interview-notices';
import { interviewActivityStage } from './interview-activity';
import { useInterviewActivity } from './use-interview-activity';
import { useClosingPresentation } from './use-closing-presentation';

function InterviewBody({ id, videoRoom = false }: { id: string; videoRoom?: boolean }) {
  const flow = useInterviewFlow();
  const router = useRouter();
  const Workspace = videoRoom ? VideoInterviewWorkspace : InterviewWorkspace;
  const { state: account } = useSession();
  const load = useCallback((signal: AbortSignal) => interviewsApi.read(id, signal), [id]);
  const resource = useLiveResource(
    load,
    (v) =>
      v.generation_status === 'pending' ||
      ['pending', 'waiting_material'].includes(v.preparation?.status ?? '') ||
      Boolean(
        ['in_progress', 'paused'].includes(v.status) &&
          v.target_at &&
          Date.now() >= Date.parse(v.target_at) - 30000,
      ),
    { retryReadErrors: true },
  );
  const stream = useInterviewStream(id, resource.value, resource.accept, resource.refresh);
  const command = useLiveCommand(() => void resource.refresh());
  const [draft, setDraft] = useState<{ key: string; text: string; cleared?: string }>({
    key: '',
    text: '',
  });
  const [storageError, setStorageError] = useState('');
  const [finish, setFinish] = useState(false);
  const restoreVoice = useRef<(() => void) | null>(null);
  const [now, setNow] = useState(Date.now());
  const v = resource.value;
  const presentation = useQuestionPresentation(v);
  const turn = v?.turns.at(-1);
  const terminal = v?.status === 'completed' || v?.status === 'failed';
  const userId = account.status === 'signed_in' ? account.session.user.id : '';
  const draftKey = userId && turn ? `interviewlab:live:${userId}:${id}:${turn.id}` : '';
  useEffect(() => {
    if (!draftKey) return;
    let text = '';
    try {
      const saved = sessionStorage.getItem(draftKey) ?? '';
      text = maskSensitiveAnswer(saved);
      if (saved !== text) sessionStorage.setItem(draftKey, text);
    } catch {
      setStorageError('浏览器无法保存草稿，请保持页面打开。');
    }
    setDraft({ key: draftKey, text });
  }, [draftKey]);
  useEffect(() => {
    if (!v?.started_at || terminal) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [v?.started_at, terminal]);
  function setText(value: string, turnId = turn?.id, cleared?: string) {
    const text = maskSensitiveAnswer(value);
    const key = userId && turnId ? `interviewlab:live:${userId}:${id}:${turnId}` : draftKey;
    if (turnId === turn?.id) {
      setDraft({ key, text, cleared });
      setStorageError('');
    }
    try {
      if (text) sessionStorage.setItem(key, text);
      else sessionStorage.removeItem(key);
    } catch {
      setStorageError('草稿仅保留在当前页面，刷新可能丢失。');
    }
  }
  const text = draft.key === draftKey ? draft.text : '';
  function accepted(result: Interview, submitted?: AnswerReceipt & { key: string }) {
    if (submitted && answerWasSaved(result, submitted)) {
      try {
        if (sessionStorage.getItem(submitted.key) === submitted.draft)
          sessionStorage.removeItem(submitted.key);
      } catch {}
      setDraft((current) => clearSubmittedDraft(current, submitted));
    }
    resource.accept(result);
    setNow(Date.now());
    restoreVoice.current = null;
    setFinish(false);
  }
  function act(action: string, body: object, submitted?: AnswerReceipt & { key: string }) {
    const input = { version: v!.version, ...body };
    command.run(
      (key) => interviewsApi.command(id, action, input, key),
      (result) => accepted(result, submitted),
    );
  }
  const voice = flow.voice;
  const activityStage = interviewActivityStage(v, text, voice);
  useInterviewActivity(v, activityStage);
  function openAnalysis() {
    clearInterviewSessionStorage(undefined, {
      ownerId: userId || undefined,
      interviewId: id,
    });
    flow.release();
    router.replace(`/interview/${id}/analysis`);
  }
  useClosingPresentation(
    id,
    Boolean(terminal && !text.trim() && !voice.supplements.length),
    voice,
    openAnalysis,
  );
  function changeFinish(open: boolean) {
    if (open) restoreVoice.current = voice.suspend();
    else {
      restoreVoice.current?.();
      restoreVoice.current = null;
    }
    setFinish(open);
  }
  useEffect(
    () => flow.bind({ id, draft: text, onDraft: setText, onView: resource.accept }),
    [id, text, draftKey],
  );
  useEffect(() => {
    if (!v) return;
    if (flow.view !== v) flow.accept(v);
    if (
      !terminal &&
      (v.status === 'ready' ||
        (v.status === 'in_progress' &&
          v.configuration.interaction_mode !== 'text_fallback' &&
          flow.phase === 'idle'))
    )
      router.replace(`/interview/${id}/prepare`);
  }, [v?.id, v?.version, v?.status]);
  if (!v)
    return (
      <>
        <header className="session-header">
          <Brand />
        </header>
        <main className="session-main" id="main-content">
          <ErrorNotice message={resource.error} retry={() => void resource.refresh()} />
          {!resource.error && <Loading />}
        </main>
      </>
    );
  if (v.status === 'ready') return <PreparationScreen view={v} />;
  if (terminal)
    return (
      <TransitionScreen
        kind="analysis"
        title="本次面试已结束"
        description={v.closing_message || '感谢你的参与，接下来会根据已保存的回答整理复盘。'}
        steps={[
          { label: '保存回答', state: 'done' },
          { label: voice.playing ? '面试官正在结束交流' : '即将进入复盘', state: 'active' },
        ]}
      >
        {text.trim() && (
          <div role="status">
            <p>以下草稿尚未提交，可选中复制保存：</p>
            <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</p>
          </div>
        )}
        <VoiceDraftRecovery voice={voice} />
        <Button onClick={openAnalysis}>查看复盘</Button>
      </TransitionScreen>
    );
  const waiting = turn?.answer_status === 'waiting';
  const limit = interviewRequestLimit(text);
  const undoClear = draft.key === draftKey && draft.cleared;
  const canAnswer =
    waiting && v.status === 'in_progress' && v.generation_status !== 'pending' && !command.blocked;
  const targetReached = v.target_at && now >= Date.parse(v.target_at);
  const workspace = interviewPresentation(v, now, stream.preview);
  const submit = () => {
    if (!canAnswer || limit) return;
    if (voice.active) {
      voice.commit();
      return;
    }
    act(
      `turns/${turn!.id}/answer`,
      { text },
      { ...answerReceipt(turn!, text, 'answer'), key: draftKey },
    );
  };
  function togglePause() {
    voice.stop();
    act(v!.status === 'paused' ? 'resume' : 'pause', {});
  }

  return (
    <>
      <Workspace
        voice={voice}
        analysisInterview={videoRoom ? v : undefined}
        samplingSuspended={finish || command.blocked}
        analysisConsent={flow.frameConsent}
        initialCamera={flow.camera}
        onCameraChange={flow.setCamera}
        jobTitle={v.job_title}
        typeLabel={workspace.typeLabel}
        interviewerLabel="AI 面试官"
        interviewerStatus={workspace.interviewerStatus}
        seconds={workspace.seconds}
        durationMinutes={interviewDurationMinutes(v)}
        turns={workspace.turns}
        current={workspace.current}
        draft={text}
        maxAnswer={INTERVIEW_MAX_ANSWER}
        canAnswer={Boolean(canAnswer)}
        restricted={!!limit}
        answerNotice={<AnswerNotice view={v} draft={text} limit={limit} voice={voice.active} />}
        draftAction={
          <button
            className="draft-action"
            type="button"
            disabled={!canAnswer || (!text && !undoClear)}
            onClick={() => (undoClear ? setText(undoClear) : setText('', turn?.id, text))}
          >
            {undoClear ? '撤销清空' : '清空草稿'}
          </button>
        }
        blocked={
          command.blocked ||
          voice.connecting ||
          Boolean(v.preparation && !['ready', 'fallback'].includes(v.preparation.status))
        }
        paused={v.status === 'paused'}
        ended={Boolean(terminal)}
        saveLabel={workspace.saveLabel}
        draftHint={storageError || (terminal && text ? '此草稿尚未提交，你仍可复制保存。' : '')}
        explanation={v.clarification}
        voiceActive={voice.active}
        voiceView={voice.display}
        workspace={
          <VoiceControls
            voice={voice}
            preferred={v.configuration.interaction_mode === 'realtime_voice'}
            disabled={v.status !== 'in_progress' || command.blocked || finish}
          />
        }
        notice={
          <>
            <ErrorNotice message={resource.error} retry={() => void resource.refresh()} />
            <ErrorNotice message={presentation.error} retry={presentation.retry} />
            <CommandNotice command={command} refresh={() => void resource.refresh()} />
            <InterviewProgressNotice
              view={v}
              targetReached={Boolean(targetReached)}
              activityStage={activityStage}
              canExtend={!command.blocked}
              onExtend={() => act('extend', {})}
              onFinish={() => changeFinish(true)}
            />
          </>
        }
        conversationNotice={
          <InterviewGenerationNotice
            key={v.generation_id}
            view={v}
            preview={stream.preview}
            blocked={command.blocked}
            onPause={togglePause}
            onRetry={(fallback) => act('generation/retry', { fallback })}
          />
        }
        interviewerNote="模拟面试中不实时打分，不提供标准答案，也不预测录用结果。"
        recordsHref="/me/interviews"
        reportHref={`/reports/${id}`}
        onText={setText}
        onSubmit={submit}
        onSkip={() => {
          if (text.trim()) {
            if (voice.display) voice.switchToText();
            setStorageError('请先提交或清空当前草稿，再跳过本题。');
            return;
          }
          voice.stop();
          act(`turns/${turn!.id}/actions`, { action: 'skip' });
        }}
        onRepeat={() => act(`turns/${turn!.id}/actions`, { action: 'repeat_question' })}
        onClarify={() => act(`turns/${turn!.id}/actions`, { action: 'clarify_question' })}
        onPause={togglePause}
        onFinish={() => changeFinish(true)}
      />
      {finish && (
        <Modal
          open
          onOpenChange={(open) => {
            if (!command.blocked) changeFinish(open);
          }}
          title="确定提前结束面试？"
          description={
            waiting && limit
              ? '当前内容超出模拟面试范围，不会作为回答提交。结束后可查看已保存的回答。'
              : waiting && text.trim()
                ? '当前回答会一并提交，随后为你呈现本场分析报告。'
                : '结束后将为你呈现本场分析报告。'
          }
        >
          <div className="dialog-actions">
            <Button
              variant="outline"
              disabled={command.blocked}
              onClick={() => changeFinish(false)}
            >
              继续面试
            </Button>
            <Button
              disabled={command.blocked}
              onClick={() => {
                const finalText = waiting && !limit ? text.trim() : '';
                act(
                  'finish',
                  {
                    reason: 'user_finished',
                    ...(finalText && turn
                      ? {
                          final_answer: {
                            turn_id: turn.id,
                            text: finalText,
                            input_mode: voice.active ? 'voice' : 'text_fallback',
                          },
                        }
                      : {}),
                  },
                  finalText && turn
                    ? {
                        ...answerReceipt(turn, text, 'finish'),
                        key: draftKey,
                      }
                    : undefined,
                );
              }}
            >
              结束面试并查看报告
            </Button>
          </div>
          <CommandNotice command={command} refresh={() => void resource.refresh()} />
        </Modal>
      )}
    </>
  );
}
export default function LiveInterview({
  id,
  videoRoom = false,
}: {
  id: string;
  videoRoom?: boolean;
}) {
  const { state } = useSession();
  if (state.status !== 'signed_in')
    return (
      <>
        <Header />
        <main className="container page-body" id="main-content">
          <SessionGate>{null}</SessionGate>
        </main>
      </>
    );
  return <InterviewBody key={`${state.session.user.id}:${id}`} id={id} videoRoom={videoRoom} />;
}
