// Checks the record a language model returned before any of it is used. The model reads the whole
// conversation and says what belongs to what; the rules stay in charge of the facts: every part must
// quote her own words, lengths of time and severity are read from those words by the rules, and one
// symptom may not borrow another's place, time or severity. Anything that breaks "English for the
// doctor" is dropped. The model writes no summaries: in testing its free text added facts she never said.
import type { AiResult, AiSymptom } from '../shared/types';
import { BANK_BY_ID, type Clause, extract, hasAny, hasNegation, normalise, readSeverity, splitClauses } from './extract';

// Devanagari, Bengali and Tamil blocks.
const INDIC = /[ऀ-ॿঀ-৿஀-௿]/;

function text(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/\s+/g, ' ').trim().slice(0, max);
  return t || undefined;
}
const english = (v: unknown, max: number) => {
  const t = text(v, max);
  return t && !INDIC.test(t) ? t : undefined;
};
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);

const NOTHING_SAID = /not (specified|mentioned|stated|provided|asked|discussed|reported)|unknown|unclear|^n\/?a$/i;
const NEGATIVE = /^(no|none|not|never|denies)\b/i;
const LENGTH_OF_TIME = /\b(day|week|month|year)s?\b/i;
/** Better or worse can only be read from words that speak of change. */
const CHANGE = ['badh', 'zyada', 'jyada', 'kam', 'ghat', 'bigad', 'sudhar', 'theek ho', 'waisa', 'vaisa', 'same', 'utna', 'worse', 'better', 'बढ़', 'ज़्यादा', 'कम', 'घट', 'बिगड़', 'वैसा', 'उतना'];
const PAIN = ['dard', 'dukh', 'pain', 'marod', 'chubh', 'दर्द', 'दुख', 'पेन', 'मरोड़', 'चुभ', 'வலி', 'ব্যথা'];
/** Topics that count only when her words are about them. */
const MUST_MENTION: Record<string, string[]> = { C5: CHANGE, P1: PAIN, P2: PAIN };
/** Topics whose answer may be a length of time. */
const ABOUT_TIME = ['F1', 'B2', 'C7', 'B7', 'B8'];
/** Items the doctor reads as one of a few set answers. */
const CHOICES: Record<string, string[]> = { C5: ['Getting worse', 'Getting better', 'About the same'] };
/**
 * Never taken as a separate answer. What, since when, where and other symptoms come from the symptom
 * list, so nothing is said twice. How bad (C3), whether periods are regular (M4) and how much
 * discharge (D3) are left to the rules: in testing the model guessed them. It misfiled treatments
 * under C6.
 */
export const NOT_FOR_MODEL = ['C1', 'C2', 'C3', 'C4', 'C6', 'C9', 'M4', 'D3'];

/** `said` is what she said. */
export function cleanAiResult(raw: unknown, said: string[]): AiResult {
  const spoken = ` ${normalise(said.join(' | '))} `;
  /** Her words, if the quote really is among them. */
  const quoted = (v: unknown): string | undefined => {
    const q = text(v, 300);
    const n = q ? normalise(q) : '';
    return n.length >= 3 && spoken.includes(` ${n} `) ? q : undefined;
  };

  const clauses = said.flatMap(splitClauses);
  /** The clauses of hers that these words come from. */
  const clausesOf = (quote: string) => {
    const q = ` ${normalise(quote)} `;
    return clauses.filter((c) => ` ${c.norm} `.includes(q) || q.includes(` ${c.norm} `));
  };

  const r = record(raw);
  const out: AiResult = { symptoms: [], slots: {} };

  const found: { symptom: AiSymptom; raw: Record<string, unknown> }[] = [];
  for (const item of list(r.symptoms, 8)) {
    const s = record(item);
    const clinical_term = english(s.clinical_term, 120);
    const quote = quoted(s.quote);
    if (!clinical_term || !quote) continue;
    // Not a complaint: something she says she does not have, or words the rules read only as an answer.
    const read = extract(quote, ['discharge']);
    if (read.terms.length ? read.terms.every((t) => t.negated) : Object.keys(read.slots).length > 0) continue;
    if (found.some((f) => f.symptom.clinical_term.toLowerCase() === clinical_term.toLowerCase())) continue;
    found.push({ symptom: { clinical_term, her_phrase: english(s.her_phrase, 120) ?? clinical_term, quote }, raw: s });
  }

  for (const { symptom, raw: s } of found) {
    /** Her words for a detail of this symptom: from its own clause, or from one that names no other. */
    const own = (v: unknown): string | undefined => {
      const quote = quoted(v);
      if (!quote) return undefined;
      const mine = clausesOf(symptom.quote);
      const free = (c: Clause) => {
        // A clause the rules read anything from, such as a colour, is about that, not about this one.
        const read = extract(c.orig, ['discharge']);
        return !read.terms.length && !Object.keys(read.slots).length && !found.some((o) => o.symptom !== symptom && clausesOf(o.symptom.quote).includes(c));
      };
      return clausesOf(quote).some((c) => mine.includes(c) || free(c)) ? quote : undefined;
    };

    const location = english(s.location, 80);
    const placed = location && !NOTHING_SAID.test(location) ? own(s.location_quote) : undefined;
    if (placed) Object.assign(symptom, { location, location_said: placed });

    const since = own(s.since_quote);
    // Read from her whole clause, so "two months ago" about her last period does not count.
    if (since && extract(since).duration) {
      const inClause = clausesOf(since).map((c) => extract(c.orig, ['discharge']).duration).find(Boolean);
      if (inClause) symptom.since = extract(since).duration;
    }

    // From the words the model points to, or from those naming the complaint: "bahut dard".
    const bad = own(s.severity_quote);
    const level = (bad ? readSeverity(bad) : undefined) ?? readSeverity(symptom.quote);
    if (level) symptom.severity = level;

    out.symptoms.push(symptom);
  }

  for (const [id, value] of Object.entries(record(r.slots))) {
    // Intimate (B) topics are left to the rules too.
    const item = BANK_BY_ID.get(id);
    if (!item || NOT_FOR_MODEL.includes(id) || item.privacy === 'B') continue;
    const { answer: a, quote: q } = record(value);
    const quote = quoted(q);
    let answer = english(a, 120);
    if (!answer || !quote || NOTHING_SAID.test(answer)) continue;
    if (answer.toLowerCase() === item.label_en.toLowerCase()) continue; // says nothing
    // Words that only name a complaint answer no further topic: reading them again would repeat it.
    const asked = ` ${normalise(quote)} `;
    if (out.symptoms.some((x) => ` ${normalise(x.quote)} `.includes(asked) || x.clinical_term.toLowerCase() === answer!.toLowerCase())) continue;
    if (CHOICES[id]) answer = CHOICES[id].find((c) => c.toLowerCase() === answer!.toLowerCase());
    // "No" is a clinical finding: only when her own words say no.
    if (!answer || (NEGATIVE.test(answer) && !hasNegation(quote))) continue;
    if (LENGTH_OF_TIME.test(answer) && !ABOUT_TIME.includes(id)) continue; // misfiled
    if (MUST_MENTION[id] && !hasAny(normalise(quote), MUST_MENTION[id])) continue;
    out.slots[id] = { answer, quote };
  }
  return out;
}
