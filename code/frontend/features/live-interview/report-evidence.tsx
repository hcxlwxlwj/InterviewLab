'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { Quote } from 'lucide-react';
import {
  evidenceMatches,
  maskSensitiveAnswer,
  type InterviewEvidence,
  type InterviewTurn,
} from '@interviewlab/core';
import { Modal } from '../../components/shared';

const EvidenceContext = createContext<{
  turns: InterviewTurn[];
  show: (refs: InterviewEvidence[]) => void;
} | null>(null);

export function EvidenceLink({ refs }: { refs: InterviewEvidence[] }) {
  const context = useContext(EvidenceContext);
  if (!context || !refs.length) return null;
  if (!refs.some((ref) => evidenceMatches(ref, context.turns)))
    return <small>暂无可核对的原句</small>;
  return (
    <button
      type="button"
      className="report-insight-link"
      aria-haspopup="dialog"
      onClick={() => context.show(refs)}
    >
      <Quote size={15} aria-hidden="true" />
      查看原回答
    </button>
  );
}

/** Match before masking. Only render the masked answer, even for a quote inside a phone number. */
export function CitedAnswer({ turn, refs }: { turn: InterviewTurn; refs: InterviewEvidence[] }) {
  const original = turn.answer_text ?? '';
  const answer = maskSensitiveAnswer(original);
  const ranges = refs
    .filter((ref) => evidenceMatches(ref, [turn]))
    .map(({ quote }) => {
      const start = original.indexOf(quote);
      return { start, end: start + quote.length };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const { start, end } of ranges) {
    if (end <= cursor) continue;
    if (start > cursor) parts.push(answer.slice(cursor, start));
    parts.push(<mark key={start}>{answer.slice(Math.max(start, cursor), end)}</mark>);
    cursor = end;
  }
  return (
    <p>
      {parts}
      {answer.slice(cursor)}
    </p>
  );
}

function scrollToQuote(node: HTMLDivElement | null) {
  if (node)
    requestAnimationFrame(() => node.querySelector('mark')?.scrollIntoView({ block: 'nearest' }));
}

function EvidencePreview({
  turns,
  refs,
  onSelect,
}: {
  turns: InterviewTurn[];
  refs: InterviewEvidence[];
  onSelect?: (id: string) => void;
}) {
  return (
    <div className="report-evidence-preview" ref={scrollToQuote}>
      {turns.map((turn) =>
        refs.some((ref) => evidenceMatches(ref, [turn])) ? (
          <article key={turn.id}>
            <h3>
              第 {turn.main_question_index} 题
              {turn.follow_up_index ? ` · 追问 ${turn.follow_up_index}` : ''}
            </h3>
            <p>{maskSensitiveAnswer(turn.text)}</p>
            <CitedAnswer turn={turn} refs={refs} />
            {onSelect && (
              <button
                type="button"
                className="report-insight-link"
                onClick={() => onSelect(turn.id)}
              >
                前往逐题复盘
              </button>
            )}
          </article>
        ) : null,
      )}
    </div>
  );
}

export function ReportEvidence({
  turns,
  onSelect,
  children,
}: {
  turns: InterviewTurn[];
  onSelect?: (id: string) => void;
  children: ReactNode;
}) {
  const [refs, show] = useState<InterviewEvidence[]>([]);
  return (
    <EvidenceContext.Provider value={{ turns, show }}>
      {children}
      <Modal
        open={refs.length > 0}
        onOpenChange={(open) => {
          if (!open) show([]);
        }}
        title="原回答"
        description="高亮部分是这条点评引用的原句。"
      >
        <EvidencePreview turns={turns} refs={refs} onSelect={onSelect} />
      </Modal>
    </EvidenceContext.Provider>
  );
}
