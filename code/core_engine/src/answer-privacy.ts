import type { InterviewEvidence, InterviewTurn } from './live-interview';

// Preserve offsets for evidence quotes. A phone-like prefix can already be masked
// when the rest of an identity number is typed into a controlled input.
const identityNumber = /(?<!\d)(\d{3})[\d*]{3}([ -]?)[\d*]{8}([ -]?\d{3}[\dXx])(?!\d)/g;
const mobileNumber = /(?<!\d)((?:\+?86[ -]?)?1[3-9]\d[ -]?)\d{4}([ -]?\d{4})(?!\d)/g;

export function maskSensitiveAnswer(text: string): string {
  return text.replace(identityNumber, '$1***$2********$3').replace(mobileNumber, '$1****$2');
}

export function containsMaskedNumber(text: string): boolean {
  return /\d{3}\*{3}[ -]?\*{8}[ -]?\d{3}[\dXx]|1[3-9]\d[ -]?\*{4}[ -]?\d{4}/.test(text);
}

/** A short quote from a legacy answer can fall entirely inside a masked number. */
export function maskedEvidenceQuote(ref: InterviewEvidence, turns: InterviewTurn[]): string {
  const original = turns.find(
    (t) => t.id === ref.turn_id && t.revision === ref.revision,
  )?.answer_text;
  const start = original?.indexOf(ref.quote) ?? -1;
  if (!original || start < 0) return maskSensitiveAnswer(ref.quote);
  return maskSensitiveAnswer(original).slice(start, start + ref.quote.length);
}
