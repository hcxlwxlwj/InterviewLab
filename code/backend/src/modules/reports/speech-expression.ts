import type {
  InterviewReport,
  InterviewTurn,
  SpeechExpressionObservation,
} from '@interviewlab/core';

type Hit = Pick<SpeechExpressionObservation, 'kind' | 'label'> & {
  start: number;
  end: number;
  clustered?: boolean;
  chain?: boolean;
};

// Mask quoted material without moving UTF-16 offsets used to retrieve the original wording.
const quotations =
  /“[^”]*(?:”|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|‘[^’]*(?:’|$)|"[^"]*(?:"|$)|'[^']*(?:'|$)/g;
const attribution =
  /(?:客户|用户|对方|同事|队友|同学|别人|他|她)(?:当时|曾经|曾|还|就|直接)?(?:向我|对我)?(?:投诉|抱怨|骂|说|写|喊|吐槽)|(?:引用|举例|原话|脏话|粗话|骂人|别说|不要说|不能说|没说过|这个词)/;

function maskReportedSpeech(sentence: string): string {
  if (/(?:原话|这个词|脏话|粗话|(?:客户|用户|同事|他|她)(?:当时)?说的)/.test(sentence))
    return '□'.repeat(sentence.length);
  let masked = '';
  let mention;
  while ((mention = attribution.exec(sentence))) {
    masked += sentence.slice(0, mention.index);
    sentence = sentence.slice(mention.index);
    // Only resume counting when a quoted passage has a known end.
    const quoted = /^[^，,；;。□]{0,12}[，,:：\s]*□+/.exec(sentence);
    const length = quoted?.[0].length ?? sentence.length;
    masked += '□'.repeat(length);
    sentence = sentence.slice(length);
  }
  return masked + sentence;
}

function expressionHits(original: string): Hit[] {
  const text = original
    .replace(quotations, (s) => '□'.repeat(s.length))
    .replace(/[^。！？!?\n]+/g, maskReportedSpeech);
  const hits: Hit[] = [];
  // Count a run (including ASR commas between sounds) once. Only accept an isolated sound or
  // a sound before a clear clause opener; in particular 额 in 金额、额度、额外 is lexical.
  const fillers =
    /(?:^|(?<=[，,。！？!?、；;：:\s]))(?:([额呃](?:[，,、\s]*[额呃])*)|(嗯(?:[，,、\s]*嗯)*))(?=$|[，,。！？!?、；;：:\s]|我|我们|这|那|首先|然后|当时|其实)/g;
  for (const m of text.matchAll(fillers)) {
    const end = m.index + m[0].length;
    if (
      m[2] &&
      /^(?:[，,、\s]*(?:对的?|是的?|好的?|可以|明白了)(?=[，,。！？!?\s]|$))/.test(text.slice(end))
    )
      continue;
    if (m[0] === '嗯' && /^[。！？!?\s]*$/.test(text.slice(end)) && !text.slice(0, m.index).trim())
      continue;
    hits.push({
      kind: 'filler',
      label: m[1] ? '呃／额' : '嗯',
      start: m.index,
      end,
      clustered: (m[0].match(/[呃额嗯]/g)?.length ?? 0) > 1,
    });
  }
  for (const m of text.matchAll(
    /(?:^|(?<=[，,。！？!?、；;：:\s]))(这个|那个|我们|我)(?:[，,、\s]*\1)+/g,
  )) {
    hits.push({
      kind: 'restart',
      label: m[1] + '…' + m[1],
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  // Clear, standalone interjections only. For example 我靠数据验证 is a verb phrase.
  for (const m of text.matchAll(
    /(?:^|(?<=[，,。！？!?、；;：:\s]))(呸|我靠|卧槽|我操|他妈的|妈的|操)(?=$|[，,。！？!?、；;：:\s])/g,
  )) {
    hits.push({ kind: 'wording', label: m[1], start: m.index, end: m.index + m[0].length });
  }
  let previous = '',
    run = 0,
    runStart = 0;
  let procedural = false,
    viewpoint = false;
  for (const m of text.matchAll(/[^，,。！？!?；;：:\n]+/g)) {
    const clause = m[0].trim();
    if (!clause) continue;
    const marker = /^(然后|就是说|怎么说呢)/.exec(clause)?.[1];
    if (!marker) {
      previous = '';
      run = 0;
      procedural = /(?:首先|第一步|我先|我们先|^先)/.test(clause);
      continue;
    }
    const start = m.index + m[0].indexOf(clause);
    if (marker !== previous) {
      run = 0;
      runStart = start;
      viewpoint = false;
    }
    previous = marker;
    run++;
    viewpoint ||= /^(?:我(?:觉得|认为)|其实|因为|所以|原因|结果|我的看法)/.test(
      clause.slice(marker.length),
    );
    const chain = run >= 3 && !procedural && (marker !== '然后' || viewpoint);
    hits.push({
      kind: 'connector',
      label: marker,
      start: chain && start - runStart < 90 ? runStart : start,
      end: start + marker.length,
      chain,
    });
  }
  return hits;
}

const tips: Record<Hit['kind'], string> = {
  filler: '想组织下一句话时，可以试着留一个短停顿，再从要点说起。',
  connector: '这段连续用了同一个开头。可以挑一句直接说结果，或按实际关系换成“因为”“所以”。',
  restart: '可以用这段原话重练一次：先停一下，再从想说的主语或动作说起。',
  wording: '在正式面试里，如果想换一种说法，可以直接描述当时发生了什么或自己的感受。',
};

/** A read-time projection of committed transcripts. It never feeds the scoring or agent prompts. */
export function observeSpeechExpression(
  turns: InterviewTurn[],
): InterviewReport['speech_expression'] {
  const voice = turns.filter(
    (t) => t.input_mode === 'voice' && t.answer_status === 'answered' && t.answer_text?.trim(),
  );
  if (!voice.length) return undefined;
  const groups = new Map<
    string,
    { item: SpeechExpressionObservation; turns: Set<string>; chain: boolean }
  >();
  for (const turn of voice) {
    const text = turn.answer_text!;
    for (const hit of expressionHits(text)) {
      const quote = text
        .slice(Math.max(0, hit.start - 12), Math.min(hit.start + 132, hit.end + 28))
        .trim();
      const example = { turn_id: turn.id, revision: turn.revision, quote };
      const group = groups.get(hit.label) ?? {
        item: {
          kind: hit.kind,
          label: hit.label,
          count: 0,
          answer_count: 0,
          example,
        } as SpeechExpressionObservation,
        turns: new Set<string>(),
        chain: false,
      };
      group.turns.add(turn.id);
      group.item.count++;
      group.item.answer_count = group.turns.size;
      if (hit.clustered) group.item.clustered_count = (group.item.clustered_count ?? 0) + 1;
      if (hit.chain && !group.chain) {
        group.chain = true;
        group.item.example = example;
      }
      groups.set(hit.label, group);
    }
  }
  const ranked = [...groups.values()].sort((a, b) => b.item.count - a.item.count);
  const eligible = ranked.filter(({ item, chain }) => {
    if (item.kind === 'wording') return true;
    if (item.kind === 'connector') return chain;
    return item.count >= 3 && item.answer_count >= 2;
  });
  // Limit advice to two distinct habits even when several words from the same category recur.
  const advised = new Set<Hit['kind']>();
  for (const { item } of eligible) {
    if (advised.size === 2) break;
    if (advised.has(item.kind)) continue;
    item.suggestion = tips[item.kind];
    advised.add(item.kind);
  }
  return { voice_answers: voice.length, observations: ranked.map((g) => g.item) };
}
