'use client';
import type { DeliveryFeedback, DeliveryRecommendation, Interview } from '@interviewlab/core';
export function DeliveryFeedbackPanel({
  feedback,
  interview,
}: {
  feedback?: DeliveryFeedback;
  interview: Interview;
}) {
  if (!feedback) return null;
  const priority = ['expression', 'voice', 'video'].flatMap(
    (category) => feedback.recommendations.find((r) => r.category === category) ?? [],
  );
  const rest = feedback.recommendations.filter((r) => !priority.includes(r));
  function Card({ item }: { item: DeliveryRecommendation }) {
    return (
      <article className="report-delivery-card">
        <h3>{item.title}</h3>
        <p className="report-delivery-observation">
          <strong>观察依据：</strong>
          {item.observation}
        </p>
        {item.evidence.map((e, i) => (
          <p className="field-help" key={i}>
            {e.type === 'transcript'
              ? `原句：“${e.quote}”`
              : e.type === 'video_sample'
                ? `采样时间：${new Date(e.captured_at).toISOString().replace('T', ' ').slice(0, 19)} UTC`
                : `指标：${e.metric} = ${e.value}`}
            <br />
            对应题目：{interview.turns.find((t) => t.id === e.turn_id)?.text ?? '已关联题目'}
            {e.type !== 'video_sample' ? ` · 回答版本 ${e.revision}` : ''}
          </p>
        ))}
        <p>
          <strong>建议：</strong>
          {item.advice}
        </p>
        {item.rewrite && (
          <div className="report-delivery-rewrite">
            <p>原表达：{item.rewrite.before}</p>
            <p>改写示例：{item.rewrite.after}</p>
          </div>
        )}
        <p className="report-delivery-practice">
          <strong>下次练习：</strong>
          {item.practice}
        </p>
        <p className="field-help">
          参考：
          {item.source_ids.map((id) => {
            const source = feedback!.sources.find((s) => s.id === id);
            return source ? (
              <a key={id} href={source.url} target="_blank" rel="noreferrer">
                {source.title} ↗{' '}
              </a>
            ) : null;
          })}
        </p>
      </article>
    );
  }
  return (
    <section className="panel report-delivery" aria-label="表达与视频改进建议">
      <h2>表达与视频改进建议</h2>
      {feedback.pending && <p role="status">末尾采集仍在补齐，建议会随已保存结果更新。</p>}
      {priority.map((item) => (
        <Card key={item.id} item={item} />
      ))}
      {rest.length > 0 && (
        <details>
          <summary>查看其他 {rest.length} 条建议</summary>
          {rest.map((item) => (
            <Card key={item.id} item={item} />
          ))}
        </details>
      )}
      {!feedback.recommendations.length && (
        <p>
          {feedback.status === 'collecting'
            ? '面试结束后展示反馈。'
            : '当前资料未触发具体改进项，可按下面的通用方法练习；这不代表没有改进空间。'}
        </p>
      )}
      {!!feedback.practice_guides.length && (
        <details>
          <summary>通用练习方法（不代表本场存在问题）</summary>
          {feedback.practice_guides.map((g) => (
            <div key={g.title}>
              <h3>{g.title}</h3>
              <p>{g.instruction}</p>
            </div>
          ))}
        </details>
      )}
      <details>
        <summary>参考资料与判断范围</summary>
        {feedback.sources.map((s) => (
          <p key={s.id}>
            <a href={s.url} target="_blank" rel="noreferrer">
              {s.title} ↗
            </a>{' '}
            ·{' '}
            {s.type === 'research'
              ? '研究论文'
              : s.type === 'career_guidance'
                ? '职业指导'
                : '表达训练指导'}
            <br />
            {s.application}
          </p>
        ))}
        {feedback.limitations.map((l) => (
          <p className="field-help" key={l}>
            {l}
          </p>
        ))}
      </details>
    </section>
  );
}
