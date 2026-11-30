// Dev B: what the brief puts up front, worked out from the DoctorBrief alone.
import type { DoctorBrief } from '../../../shared/types';

export type Row = DoctorBrief['coverage'][number];

/** Rows that say an answer was heard but not understood. */
export const unclear = (c: Row) => c.status === 'covered' && /not understood/i.test(c.answer);
const known = (c: Row | undefined) => (c && c.status === 'covered' && c.answer && !unclear(c) ? c.answer : undefined);
const find = (b: DoctorBrief, id: string) => b.coverage.find((c) => c.item_id === id);

export const complaint = (b: DoctorBrief) => known(find(b, 'C1')) ?? 'Reason for visit not understood: ask her';

/** Since when, how bad, which way it is going. */
export const facts = (b: DoctorBrief): string[] => ['C2', 'C3', 'C5'].map((id) => known(find(b, id))).filter((a): a is string => Boolean(a));

/** Most useful questions first; anything else keeps history-taking order. */
const ASK_FIRST = ['C2', 'C3', 'B3', 'B2', 'B9', 'B8', 'C5', 'C7'];
const rank = (c: Row) => {
  const i = ASK_FIRST.indexOf(c.item_id);
  return i < 0 ? ASK_FIRST.length : i;
};

export function askNow(b: DoctorBrief): Row[] {
  return [...b.coverage.filter(unclear), ...b.coverage.filter((c) => c.status === 'not_asked').sort((x, y) => rank(x) - rank(y))];
}

/** A plain note for the doctor to paste into the hospital record before the brief is deleted. */
export function soapNote(b: DoctorBrief): string {
  const list = (title: string, items: string[]) => (items.length ? `${title}: ${items.join('; ')}` : '');
  return [
    'SUBJECTIVE (pre-visit intake, patient-reported, not a diagnosis)',
    b.urgent_flag ? `URGENT: ${b.urgent_reason ?? 'urgent symptom described'}` : '',
    `Chief complaint: ${complaint(b)}`,
    `History: ${b.summary_en}`,
    list('Negatives', b.coverage.map((c) => known(c) ?? '').filter((a) => /^(No |None|Nothing|Not pregnant)/.test(a))),
    list('Confirm', b.terms.filter((t) => t.confidence === 'Low').map((t) => t.clinical_term)),
    list('Did not share', b.coverage.filter((c) => c.status === 'did_not_share').map((c) => c.label_en)),
    list('Still to ask', askNow(b).map((c) => c.label_en)),
  ]
    .filter(Boolean)
    .join('\n');
}
