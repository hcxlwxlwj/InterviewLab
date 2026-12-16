import {
  maskSensitiveAnswer,
  maskedEvidenceQuote,
  type InterviewReport,
  type InterviewTurn,
  type SpeechExpressionObservation,
} from '@interviewlab/core';

const categories: Record<SpeechExpressionObservation['kind'], string> = {
  filler: '填充音',
  connector: '分句开头',
  restart: '重复起句',
  wording: '场合用词',
};

export function SpeechExpression({
  data,
  turns,
  onSelect,
}: {
  data: NonNullable<InterviewReport['speech_expression']>;
  turns: InterviewTurn[];
  onSelect: (id: string) => void;
}) {
  const max = Math.max(1, ...data.observations.map((item) => item.count));
  return (
    <section className="panel speech-expression" aria-label="口语表达观察">
      <h2>口语表达观察</h2>
      <p>{data.voice_answers} 道语音回答 · 根据转写统计，不计入评分</p>
      {data.observations.length === 0 && <p>转写中未识别到本栏关注的表达。</p>}
      {data.observations.map((item) => {
        const turn = turns.find(
          (t) => t.id === item.example.turn_id && t.revision === item.example.revision,
        );
        return (
          <article key={item.label}>
            <details>
              <summary>
                <span>
                  <strong>{item.label}</strong> <small>{categories[item.kind]}</small>
                </span>
                <span className="speech-frequency" aria-hidden="true">
                  <i style={{ width: (100 * item.count) / max + '%' }} />
                </span>
                <span>
                  {item.count} 处 · {item.answer_count} 道回答
                </span>
              </summary>
              {Boolean(item.clustered_count) && (
                <p>其中 {item.clustered_count} 处为连续填充音，每组计一次。</p>
              )}
              <blockquote>{maskedEvidenceQuote(item.example, turns)}</blockquote>
              {turn && (
                <button
                  type="button"
                  className="report-insight-link"
                  onClick={() => onSelect(turn.id)}
                >
                  查看第 {turn.main_question_index} 题
                  {turn.follow_up_index ? '追问 ' + turn.follow_up_index : ''}原回答
                </button>
              )}
            </details>
            {item.suggestion && (
              <p className="speech-tip">{maskSensitiveAnswer(item.suggestion)}</p>
            )}
          </article>
        );
      })}
    </section>
  );
}
