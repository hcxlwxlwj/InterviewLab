'use client';
import type { Interview, VoiceAnalysisReport, VoiceDeliveryMetrics } from '@interviewlab/core';

function Metrics({ value }: { value: VoiceDeliveryMetrics }) {
  return (
    <dl className="report-voice-stats">
      <div>
        <dt>有效发声</dt>
        <dd>
          {(value.speaking_duration_ms / 1000).toFixed(1)}
          <small> 秒</small>
        </dd>
      </div>
      <div>
        <dt>语速（含片段内停顿）</dt>
        <dd>
          {value.speech_rate_chars_per_minute ?? '—'}
          <small> 字符/分钟</small>
        </dd>
      </div>
      <div>
        <dt>片段内停顿</dt>
        <dd>
          {value.pause_count}
          <small> 次 · {(value.pause_duration_ms / 1000).toFixed(1)} 秒</small>
        </dd>
      </div>
      <div>
        <dt>相对数字音量</dt>
        <dd>
          {value.mean_volume_dbfs ?? '—'}
          <small> dBFS</small>
        </dd>
      </div>
    </dl>
  );
}
export function VoiceAnalysisPanel({
  analysis,
  interview,
}: {
  analysis: VoiceAnalysisReport | undefined;
  interview: Interview;
}) {
  if (!analysis) return null;
  return (
    <section className="panel report-voice-analysis" aria-label="声音表现分析">
      <div className="report-module-title">
        <div>
          <h2>声音表现</h2>
          <p>
            作答期间同步统计，已采集 {analysis.coverage.observed_turns}/
            {analysis.coverage.voice_answer_turns} 个语音回答。
          </p>
        </div>
      </div>
      {analysis.pending && <p role="status">正在补齐最后一段声音统计…</p>}
      {analysis.metrics ? (
        <>
          <Metrics value={analysis.metrics} />
          {analysis.status === 'partial' && (
            <p className="field-help">本场部分语音未完整采集，以下指标仅覆盖已采集片段。</p>
          )}
          <details>
            <summary>查看逐题声音统计</summary>
            <div className="report-voice-turns">
              {analysis.turns.map((turn) => (
                <article key={turn.turn_id}>
                  <h3>{interview.turns.find((t) => t.id === turn.turn_id)?.text ?? '对应回答'}</h3>
                  {turn.metrics ? (
                    <>
                      <Metrics value={turn.metrics} />
                      {turn.status === 'partial' && <p className="field-help">此题采集不完整。</p>}
                    </>
                  ) : (
                    <p>此题尚未采集声音指标。</p>
                  )}
                </article>
              ))}
            </div>
          </details>
        </>
      ) : (
        <p>本场尚未采集到可用声音指标，回答内容分析可继续查看。</p>
      )}
      <p className="field-help">
        停顿按有效说话片段内至少0.8秒的静音统计。语速按转写字符和有效片段时长估算。音量是设备相关的数字相对值，受麦克风与降噪设置影响。
      </p>
    </section>
  );
}
