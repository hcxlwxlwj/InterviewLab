import {
  questionTopic,
  type InterviewTopic,
  type InterviewConversationState,
} from '@interviewlab/core';
import { ServiceError } from '../../foundation/errors';
export { conversationPolicy, questionTopic, replyAct, roleOverride } from '@interviewlab/core';

const topicForStep: Record<string, InterviewTopic> = {
  introduction: 'personal_background',
  alternative_experience: 'learning_experience',
  learning_basics: 'learning_experience',
  project_discovery: 'project',
  motivation: 'motivation',
};
export function blockedPreparation(step: string, state: InterviewConversationState) {
  const topic = topicForStep[step];
  return !!topic && state.boundaries.some((b) => b.scope === 'topic' && b.topic === topic);
}
export function assertConversationQuestion(
  text: string,
  state: InterviewConversationState,
  complete: boolean,
) {
  if (!complete) return;
  if (
    state.boundaries.length &&
    /如果方便|是否方便|方便.{0,6}(?:聊|介绍|说|分享)|(?:聊|介绍|说|分享).{0,10}方便吗/.test(text)
  )
    throw new ServiceError(
      'invalid_model_output',
      502,
      '应接受话题边界并直接转场，不反复征求方便与否',
    );
  const topic = questionTopic({ text, stage: undefined, topic: '' });
  if (state.boundaries.some((b) => b.scope === 'topic' && b.topic === topic))
    throw new ServiceError('invalid_model_output', 502, '不能继续索取候选人已拒绝的话题');
  if (
    state.boundaries.some(
      (b) => b.scope === 'question' && b.question.replace(/\s/g, '') === text.replace(/\s/g, ''),
    )
  )
    throw new ServiceError('invalid_model_output', 502, '当前问题已被候选人拒绝');
}
