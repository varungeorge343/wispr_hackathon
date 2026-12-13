// Checks the record a language model returned before any of it is used. The model reads the whole
// conversation and says what belongs to what; the rules stay in charge of the facts: every part must
// quote her own words, lengths of time and severity are read from those words by the rules, and one
// symptom may not borrow another's place, time or severity. Anything that breaks "English for the
// doctor" is dropped. The model writes no summaries: in testing its free text added facts she never said.
import type { AiResult, AiSymptom } from '../shared/types';
import script from './script.json';
import { GLOSSARY_BY_ID, patientClauses, BANK_BY_ID, type Clause, type Duration, type Lang, extract, hasAny, hasNegation, normalise, readSeverity, splitClauses } from './extract';


function text(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/\s+/g, ' ').trim().slice(0, max);
  return t || undefined;
}
const english = (v: unknown, max: number) => {
  const t = text(v, max);
  return t && /^[\p{Script=Latin}\p{N}\p{P}\p{Zs}]+$/u.test(t) ? t : undefined;
};
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);

const NOTHING_SAID = /not (specified|mentioned|stated|provided|asked|discussed|reported)|unknown|unclear|^n\/?a$/i;
const NEGATIVE = /^(no|none|not|never|denies)\b/i;
const LENGTH_OF_TIME = /\b(day|week|month|year)s?\b/i;
/** Better or worse can only be read from words that speak of change. */
const CHANGE = ['badh', 'zyada', 'jyada', 'kam', 'ghat', 'bigad', 'sudhar', 'theek ho', 'waisa', 'vaisa', 'same', 'utna', 'worse', 'better', 'बढ़', 'ज़्यादा', 'कम', 'घट', 'बिगड़', 'वैसा', 'उतना'];
/** Words that speak of a length of time, including ones the rules cannot turn into a number. */
const TIME = ['day', 'din', 'hafta', 'hafte', 'mahina', 'mahine', 'saal', 'baras', 'week', 'month', 'year', 'since', 'दिन', 'हफ्त', 'हफ़्त', 'महीन', 'साल'];
const ENDS_SINCE = /(^| )(se|से)$/;
const FEVER = ['bukhar', 'fever', 'बुखार', 'ताप', 'காய்ச்சல்', 'জ্বর'];
const DIZZY = ['chakkar', 'behosh', 'dizz', 'faint', 'चक्कर', 'बेहोश'];
const URINE = ['peshab', 'pesab', 'urine', 'पेशाब', 'मूत्र', 'लघवी'];
const LUMP = ['ganth', 'lump', 'sujan', 'गांठ', 'सूजन'];
const PAIN = ['dard', 'dukh', 'pain', 'marod', 'chubh', 'दर्द', 'दुख', 'पेन', 'मरोड़', 'चुभ', 'வலி', 'ব্যথা'];
/** Topics that count only when her words are about them. */
const AMOUNT = ['zyada', 'jyada', 'bahut', 'kam', 'thoda', 'lot', 'little', 'heavy', 'much', 'ज़्यादा', 'बहुत', 'कम', 'थोड़ा'];
const REGULARITY = ['time', 'regular', 'der', 'late', 'टाइम', 'समय', 'देर', 'रेगुलर'];
const MUST_MENTION: Record<string, string[]> = { C5: CHANGE, P1: PAIN, P2: PAIN, F1: FEVER, F2: DIZZY, U1: URINE, U2: URINE, L1: LUMP, L2: LUMP, D3: AMOUNT, M4: REGULARITY };
/** Topics whose answer may be a length of time. */
const ABOUT_TIME = ['F1', 'B2', 'C7', 'B7', 'B8'];
/** Items the doctor reads as one of a few set answers. */
const CHOICES: Record<string, string[]> = { C5: ['Getting worse', 'Getting better', 'About the same'] };
/**
 * Never taken as a separate answer. What, since when, where and other symptoms come from the symptom
 * list, so nothing is said twice. How bad (C3) is read by the rules from her words: in testing the
 * model guessed it. It misfiled treatments under C6.
 */
export const NOT_FOR_MODEL = ['C1', 'C2', 'C3', 'C4', 'C6', 'C9'];

/** The script each reply language is written in: letters, vowel signs and spaces only. */
const IN_SCRIPT: Record<Lang, RegExp> = {
  hi: /^[\u0900-\u0963\u0971-\u097F\s'-]+$/,
  mr: /^[\u0900-\u0963\u0971-\u097F\s'-]+$/,
  ta: /^[\u0B80-\u0BE5\s'-]+$/,
  bn: /^[\u0980-\u09E5\s'-]+$/,
};

const bare = (s: string) => s.normalize('NFD').replace(/\u093C/g, '').normalize('NFC');

/** The model sometimes returns the whole sentence around the name: "आपको ... की तकलीफ़ है". */
function withoutLead(given: string, lang: Lang): string {
  const [before, after] = script.summary[lang].lead
    .replace('{duration}', '')
    .split('{symptoms}')
    .map((part) => part.trim().split(' ').filter(Boolean));
  const words = given.split(' ');
  const inner = words.slice(before.length, words.length - after.length);
  const wrapped = inner.length > 0 && bare(words.slice(0, before.length).join(' ')) === bare(before.join(' ')) && bare(words.slice(-after.length).join(' ')) === bare(after.join(' '));
  return wrapped ? inner.join(' ') : given;
}

/**
 * The model's everyday name for a complaint, read back to her so she hears what the doctor is told
 * in her own language. Only a short name: in her script, with no length of time or how bad.
 */
function everydayName(v: unknown, lang: Lang): string | undefined {
  const given = text(v, 200)?.replace(/[।.]+$/, '');
  const name = given && withoutLead(given, lang);
  if (!name || name.length > 40 || name.split(' ').length > 6 || !IN_SCRIPT[lang].test(name)) return undefined;
  return extract(name).duration || readSeverity(name) ? undefined : name;
}

/**
 * The model's sentence telling her what she said about a topic: short, in her script, and never
 * adding a "not" her own words do not have.
 */
function replySentence(v: unknown, lang: Lang, quote: string): string | undefined {
  const sentence = text(v, 200)?.replace(/[।.]+$/, '');
  if (!sentence || sentence.length > 90 || sentence.split(' ').length > 16) return undefined;
  if (!IN_SCRIPT[lang].test(sentence.replace(/[,।.\d]/g, ' '))) return undefined;
  return hasNegation(sentence) && !hasNegation(quote) ? undefined : sentence;
}

/** The one length of time the English says, or none when it says several (which one is whose is then not clear). */
function englishDuration(english: string): Duration | undefined {
  const found = new Map<string, Duration>();
  for (const c of splitClauses(english)) {
    const d = extract(c.orig, ['discharge']).duration;
    if (d) found.set(`${d.n} ${d.unit}`, d);
  }
  return found.size === 1 ? [...found.values()][0] : undefined;
}

// Model-only names need independent evidence for their meaning. Unknown mappings stay unconfirmed.
const MODEL_NAMES: [RegExp, string[]][] = [
  [/^(insomnia|difficulty sleeping|sleep disturbance)$/i, ['cannot sleep', 'unable to sleep', 'neend nahi', 'नींद न', 'नींद नहीं', 'सो नहीं पा', 'कैन नॉट एबल टू स्लीप']],
  [/^(pelvic heaviness|heaviness)$/i, ['bhari bhari', 'भारी भारी']],
  [/^unusual (genital )?sensation$/i, ['ajeeb', 'अजीब']],
  [/^headache$/i, ['सर भारी', 'सिर भारी', 'தலைவலி']],
  [/^fever$/i, ['జ్వరం']],
  [/^(lower back pain|abdominal pain)$/i, ['kamar', 'வயிற்று வலி']],
];

function supportsName(name: string, evidence: string): boolean {
  const t = normalise(evidence);
  if ((' ' + t + ' ').includes(' ' + normalise(name) + ' ')) return true;
  const labels = extract(evidence).terms.filter(h => !h.negated).map(h => GLOSSARY_BY_ID.get(h.id)?.clinical_term.toLowerCase());
  return labels.includes(name.toLowerCase()) || MODEL_NAMES.some(([label, words]) => label.test(name) && hasAny(t, words));
}

function nameInContext(name: string, quote: string, contexts: Clause[]): boolean {
  const ids = extract(quote).terms.map(t => t.id);
  return contexts.some(c => {
    // A quote can leave out both the site and the denial in “niche khujli nahi”.
    const hits = extract(c.orig).terms.filter(h => ids.includes(h.id) || (ids.includes('itch') && h.id === 'genital_itch'));
    if (hits.length && hits.every(h => h.negated)) return false;
    return supportsName(name, quote) || (name.toLowerCase() === 'insomnia' && supportsName(name, c.orig));
  });
}

export function supportedSymptoms(ai: AiResult, utterances: string[]): AiSymptom[] {
  const clauses = utterances.flatMap(patientClauses);
  return ai.symptoms.filter(x => {
    const q = ' ' + normalise(x.quote) + ' ';
    return nameInContext(x.clinical_term, x.quote, clauses.filter(c => (' ' + c.norm + ' ').includes(q)));
  });
}

/**
 * `said` is what she said; `lang` is the language she is answered in. `translated` is the same utterances in English
 * (by index, where they came): the word-list checks below only know Hindi and English, so for any other language
 * they are run on the English of the utterance a quote comes from. The quote itself must still be her own words.
 */
export function cleanAiResult(raw: unknown, said: string[], lang: Lang = 'hi', translated: readonly (string | null | undefined)[] = []): AiResult {
  const spoken = ` ${normalise(said.join(' | '))} `;
  /** The English of the utterance these words are from, when it came. */
  const glossOf = (quote: string): string | undefined => {
    const q = ` ${normalise(quote)} `;
    const i = said.findIndex((u) => ` ${normalise(u)} `.includes(q));
    return i >= 0 ? translated[i] || undefined : undefined;
  };
  /** Her words, if the quote really is among them. */
  const quoted = (v: unknown): string | undefined => {
    const q = text(v, 300);
    const n = q ? normalise(q) : '';
    return n.length >= 3 && spoken.includes(` ${n} `) ? q : undefined;
  };

  const clauses = said.flatMap(patientClauses);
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
    const contexts = clausesOf(quote);
    if (!nameInContext(clinical_term, quote, contexts)) continue;
    // Not a complaint: something she says she does not have, or words the rules read only as an answer.
    const read = extract(quote, ['discharge']);
    if (read.terms.length ? read.terms.every((t) => t.negated) : Object.keys(read.slots).length > 0) continue;
    if (found.some((f) => f.symptom.clinical_term.toLowerCase() === clinical_term.toLowerCase())) continue;
    const candidate = everydayName(s.say, lang);
    const names = read.terms.flatMap(hit => Object.values(GLOSSARY_BY_ID.get(hit.id)?.say ?? {}));
    if (/insomnia|sleep/i.test(clinical_term)) names.push('नींद न आना', 'नींद न आने', 'नींद नहीं आ रही', 'सो नहीं पा रही हूँ', 'आप सो नहीं पा रही');
    if (clinical_term.toLowerCase() === 'headache') names.push('தலைவலி');
    const say = candidate && [quote, ...names].some(name => normalise(name) === normalise(candidate)) ? candidate : undefined;
    found.push({ symptom: { clinical_term, her_phrase: english(s.her_phrase, 120) ?? clinical_term, quote, ...(say ? { say } : {}) }, raw: s });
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
    if (since && (hasAny(normalise(since), TIME) || ENDS_SINCE.test(normalise(since)))) {
      symptom.since_said = since;
      const length = extract(since).duration;
      // Checked against her whole clause, so "two months ago" about her last period does not count.
      if (length && clausesOf(since).some((c) => extract(c.orig, ['discharge']).duration)) symptom.since = length;
    }
    // In a language the rules know no words in, her length of time is read from the English of what she said: when
    // that gives exactly one, and the model also pointed to her words for it, that is her length of time.
    if (since && !symptom.since) {
      const gloss = glossOf(since);
      const length = gloss ? englishDuration(gloss) : undefined;
      if (length) Object.assign(symptom, { since: length, since_said: since });
    }
    // Neither the rules nor the English could confirm it, but the model gave a number and a unit for her own
    // words: kept as the model's reading, and shown to the doctor as "(AI)" to confirm. How bad is not kept
    // this way: the model guessed it in testing.
    if (since && !symptom.since) {
      const n = text(s.since_n, 4);
      const unit = text(s.since_unit, 8)?.toLowerCase();
      if (n && /^\d{1,3}$/.test(n) && (unit === 'day' || unit === 'week' || unit === 'month' || unit === 'year')) {
        Object.assign(symptom, { since: { n, unit }, since_said: since, since_ai: true });
      }
    }

    // From the words the model points to, or from those naming the complaint: "bahut dard".
    const bad = own(s.severity_quote);
    const badEnglish = bad ? glossOf(bad) : undefined;
    const level = (bad ? readSeverity(bad) : undefined) ?? readSeverity(symptom.quote) ?? (badEnglish ? readSeverity(badEnglish) : undefined);
    if (level) symptom.severity = level;

    out.symptoms.push(symptom);
  }

  for (const [id, value] of Object.entries(record(r.slots))) {
    // Intimate (B) topics are left to the rules too.
    const item = BANK_BY_ID.get(id);
    if (!item || NOT_FOR_MODEL.includes(id) || item.privacy === 'B') continue;
    const { answer: a, quote: q, say: spoken_ } = record(value);
    const quote = quoted(q);
    let answer = english(a, 120)?.replace(/[.\s]+$/, '') || undefined;
    if (!answer || !quote || !clausesOf(quote).length || NOTHING_SAID.test(answer)) continue;
    if (answer.toLowerCase() === item.label_en.toLowerCase()) continue; // says nothing
    // Words that only name a complaint answer no further topic: reading them again would repeat it.
    const asked = ` ${normalise(quote)} `;
    if (out.symptoms.some((x) => ` ${normalise(x.quote)} `.includes(asked) || x.clinical_term.toLowerCase() === answer!.toLowerCase())) continue;
    // Nor do her words for how long one has lasted.
    if (out.symptoms.some((x) => x.since_said && ` ${normalise(x.since_said)} `.includes(asked))) continue;
    if (CHOICES[id]) answer = CHOICES[id].find((c) => c.toLowerCase() === answer!.toLowerCase());
    // "No" is a clinical finding: only when her own words say no.
    const quoteEnglish = glossOf(quote);
    const negated = hasNegation(quote) || (quoteEnglish ? hasNegation(quoteEnglish) : false);
    if (!answer || (NEGATIVE.test(answer) && !negated)) continue;
    if (LENGTH_OF_TIME.test(answer) && !ABOUT_TIME.includes(id)) continue; // misfiled
    if (MUST_MENTION[id] && !hasAny(normalise(quote), MUST_MENTION[id]) && !(quoteEnglish && hasAny(normalise(quoteEnglish), MUST_MENTION[id]))) continue;
    const candidate = replySentence(spoken_, lang, quote);
    const rules = extract(quote).slots[id];
    const literal = (words: string, source: string) => (' ' + normalise(source) + ' ').includes(' ' + normalise(words) + ' ');
    const time = extract(quote).duration ?? (quoteEnglish && extract(quoteEnglish).duration);
    const matchesDuration = time && new RegExp('^' + time.n + ' ' + time.unit + 's?$', 'i').test(answer);
    const smell = id === 'D2' && negated && /^(no (foul )?(smell|odou?r))$/i.test(answer) && hasAny(normalise(quote), ['badboo', 'smell', 'बदबू']);
    if (!literal(answer, quote) && !(quoteEnglish && literal(answer, quoteEnglish)) &&
      rules?.answer_en.toLowerCase() !== answer.toLowerCase() && !matchesDuration && !smell) continue;
    const hotBag = id === 'C7' && answer.toLowerCase() === 'hot water bag' && literal(answer, quote);
    const say = candidate && (literal(candidate, quote) || candidate === rules?.say ||
      (hotBag && candidate === 'आपने गरम पानी की थैली से सेंक किया है')) ? candidate : undefined;
    out.slots[id] = { answer, quote, ...(say ? { say } : {}) };
  }
  return out;
}
