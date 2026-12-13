// Dev A: turns one utterance into slot updates, glossary terms, modules and red flags.
// Deterministic: rules and the JSON files only, no model.
import type { Confidence } from '../shared/types';
import bankData from './questionBank.json';
import glossaryData from './glossary.json';
import flagsData from './redFlags.json';

export type Lang = 'hi' | 'ta' | 'bn' | 'mr';
export type Group = 'problem' | 'associated' | 'health';

export interface BankItem {
  id: string;
  label_en: string;
  group: Group;
  module: string;
  privacy: 'none' | 'A' | 'B';
  order: number;
  topic_words: string[];
  ask: Record<Lang | 'en', string>;
  applies_if?: string[];
}

export interface GlossaryEntry {
  id: string;
  lang: string;
  phrase: string;
  chief?: boolean;
  module?: string;
  variants: string[];
  /** The entry counts only when one of these is in the same clause. */
  needs?: string[];
  say: Partial<Record<Lang, string>>;
  /** Wording for the read-back once she has said the colour is not white. */
  say_other_colour?: Partial<Record<Lang, string>>;
  clinical_term: string;
  confidence: Confidence;
  fills?: string[];
}

interface RedFlag {
  id: string;
  reason_en: string;
  all_of: string[][];
}

export const BANK = bankData as BankItem[];
export const GLOSSARY = glossaryData as GlossaryEntry[];
const FLAGS = flagsData as RedFlag[];
/** The red-flag rules' ids, for anything that must name one. */
export const FLAG_IDS: readonly string[] = FLAGS.map((f) => f.id);
export const BANK_BY_ID = new Map(BANK.map((item) => [item.id, item]));
export const GLOSSARY_BY_ID = new Map(GLOSSARY.map((entry) => [entry.id, entry]));

/** A slot filled by one utterance. `say` is the patient-language sentence ('any' = her own words). */
export interface Slot {
  status: 'covered' | 'did_not_share';
  answer_en: string;
  sentence_en?: string;
  say?: string;
  sayLang?: 'hi' | 'any' | 'reply'; // 'reply': the model's sentence, already in her reply language
}

export type DurationUnit = 'day' | 'week' | 'month' | 'year';
export interface Duration {
  n: string; // '3', '1.5', 'few', 'many', 'yesterday'
  unit: DurationUnit;
}
export type Severity = 'Severe' | 'Moderate' | 'Mild';

export interface TermHit {
  id: string;
  negated: boolean;
  /** Matched with one letter out (a mishearing): always Low confidence. */
  fuzzy?: boolean;
}

export interface Extraction {
  slots: Record<string, Slot>;
  terms: TermHit[];
  modules: string[];
  flags: string[];
  duration?: Duration;
  severity?: Severity;
  details: Record<string, { since?: Duration; severity?: Severity }>;
  /** She refused or said she did not know. */
  declined?: boolean;
}

// ---------- normalising ----------

const DIGITS: Record<string, string> = {};
for (const zero of [0x0966, 0x09e6, 0x0be6]) {
  for (let i = 0; i < 10; i++) DIGITS[String.fromCharCode(zero + i)] = String(i);
}

/**
 * Lower-cases, drops punctuation and the Devanagari nukta, folds chandrabindu to anusvara,
 * and folds common romanised spelling variants (paani/pani, khoon/khun, zyada/jyada, chakkar/chakar).
 * Applied to both the text and every pattern, so they always meet in the same form.
 */
export function normalise(input: string): string {
  let t = input.normalize('NFD').replace(/़/g, '').normalize('NFC').toLowerCase();
  t = t.replace(/don['’]t/g, 'do not').replace(/doesn['’]t/g, 'does not');
  t = t.replace(/ँ/g, 'ं');
  t = t.replace(/ी/g, 'ि').replace(/ू/g, 'ु'); // long and short i/u are often confused (बदबू / बदबु)
  t = t.replace(/[०-९০-৯௦-௯]/g, (d) => DIGITS[d] ?? d);
  t = t.replace(/[.,!?;:।॥|"'“”‘’()[\]{}\-–—…/\\*_]+/g, ' ');
  t = t
    .replace(/aa+/g, 'a')
    .replace(/ee+/g, 'i')
    .replace(/oo+/g, 'u')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/ph/g, 'f')
    .replace(/([bcdfghjklmnpqrstvxy])\1+/g, '$1');
  return t.replace(/\s+/g, ' ').trim();
}

const normCache = new Map<string, string>();
function n(s: string): string {
  let v = normCache.get(s);
  if (v === undefined) {
    v = normalise(s);
    normCache.set(s, v);
  }
  return v;
}

/** Positions where `pattern` starts a word in `text` (both normalised). `prefix` allows a suffix after it. */
function positions(text: string, pattern: string, prefix = false): number[] {
  const p = n(pattern);
  if (!p) return [];
  const padded = ` ${text} `;
  const out: number[] = [];
  let from = 0;
  for (;;) {
    const i = padded.indexOf(` ${p}`, from);
    if (i < 0) break;
    const after = padded[i + 1 + p.length];
    if (prefix || after === ' ') out.push(i); // i is the index in `text` of the match start
    from = i + 1;
  }
  return out;
}

/** True when any phrase starts a word in the text. Phrases match with any ending (stems). */
export function hasAny(text: string, phrases: readonly string[]): boolean {
  return phrases.some((p) => positions(text, p, true).length > 0);
}

function hasWord(text: string, phrases: readonly string[]): boolean {
  return phrases.some((p) => positions(text, p, false).length > 0);
}

function blank(text: string, start: number, length: number): string {
  return text.slice(0, start) + ' '.repeat(length) + text.slice(start + length);
}

const NEGATIONS = ['nahi', 'nahin', 'nai', 'na', 'नहीं', 'नही', 'ना', 'নেই', 'না', 'இல்லை', 'नाही', 'no', 'not', 'cannot', 'cant', 'never'];
const NEG_SKIP = ['se', 'to', 'toh', 'bhi', 'hai', 'ka', 'ki', 'koi', 'से', 'तो', 'भी', 'है', 'का', 'की', 'हुआ', 'होता', 'हुई', 'आया', 'पडले', 'आला', 'होत', 'হয়', 'হয়েছে', 'হচ্ছে', 'করছে', 'வருவது', 'இருப்பது'];

/** English puts it first: "no smell", "without any itching". */
const BEFORE = ['not', 'never', 'without', 'no', 'नो'];
const BEFORE_SKIP = ['have', 'a', 'had', 'any', 'bad', 'foul', 'more', 'such'];

function negatedBefore(text: string, start: number): boolean {
  const words = text.slice(0, start).trim().split(' ').filter(Boolean).slice(-5).reverse();
  for (const w of words) {
    if (BEFORE.some((neg) => n(neg) === w)) return true;
    if (!BEFORE_SKIP.some((s) => n(s) === w)) return false;
  }
  return false;
}

/** Is the word after position `end` a negation (skipping small particles)? */
function negatedAfter(text: string, end: number): boolean {
  const words = text.slice(end).trim().split(' ').filter(Boolean).slice(0, 3);
  for (const w of words) {
    if (NEGATIONS.some((neg) => n(neg) === w)) return true;
    if (!NEG_SKIP.some((s) => n(s) === w)) return false;
  }
  return false;
}

/** Is there a use of one of the phrases that she does not deny? "khoon nahi ruk raha" denies nothing. */
function affirmed(text: string, phrases: readonly string[], prefix = true): boolean {
  return phrases.some((p) =>
    positions(text, p, prefix).some((i) => {
      const space = text.indexOf(' ', i + n(p).length);
      const end = space < 0 ? text.length : space;
      if (negatedBefore(text, i)) return false;
      const goesOn = text.slice(end).trim().split(' ').slice(0, 4).some((w) => [n('ruk'), n('band'), n('रुक'), n('बंद')].some((s) => w.startsWith(s)));
      return goesOn || !negatedAfter(text, end);
    }),
  );
}

// ---------- clauses and declines ----------

export interface Clause {
  orig: string;
  norm: string;
}

const CLAUSE_SPLIT = /[,.;!?।\n]+|\s+(?:aur|और|lekin|लेकिन|par phir|phir|फिर|and|but|आणि|पण|আর|কিন্তু|மேலும்|மற்றும்|ஆனால்)\s+/i;

export function splitClauses(text: string): Clause[] {
  return text
    .split(CLAUSE_SPLIT)
    .map((c) => c.trim())
    .filter(Boolean)
    .map((orig) => ({ orig, norm: normalise(orig) }));
}

// Scope is carried across a conjunction until a new speaker/subject is named.
const NON_PATIENT = [
  'pati ko', 'पति को', 'my husband has', 'my wife has', 'my sister', 'my daughter', 'my mother', 'my friend', 'my brother', 'she has', 'she had', 'meri behen', 'meri bahan', 'meri sister',
  'मेरी बहन', 'बहन को', 'अम्मा को', 'अक्का', 'அக்காவு', 'என் அக்கா', 'என் தங்கை', 'আমার দিদি', 'আমার বোন', 'माझ्या बहिण', 'माझी बहीण',
  'movie', 'film', 'actress', 'he had', 'he has', 'my aunt', 'my cousin', 'do i have', 'does that mean', 'would i', 'what is', 'song', 'lyrics', 'character', 'if', 'what does', 'could i', 'can this', 'agar', 'अगर', 'यदि', 'যদি', 'जर',
  'ஒருவேளை', 'என்ன செய்வ', 'வந்தால்', 'இருந்தால்', 'என்றால்', 'போனால்',
  'battery', 'pipe', 'kettle', 'my phone', 'mera phone', 'bus', 'बस का', 'बस की', 'என் போன்', 'আমার ফোন', 'माझा फोन',
];
const NEW_SUBJECT = /^(?:i |mujhe |मुझे |मला |எனக்கு |আমার )/i;

export function patientClauses(text: string): Clause[] {
  const result: Clause[] = [];
  for (const sentence of text.split(/[.!?।;\n]+/)) {
    let excluded = false;
    // In casual speech the return to "I" often has no conjunction or pause.
    const separated = sentence.replace(/(இருக்கிறது|இருக்கிறேன்|হয়েছে|আছে|आहे)\s+(?=எனக்கு|আমার|मला)/g, '$1, ');
    for (const c of splitClauses(separated)) {
      if (NEW_SUBJECT.test(c.orig)) excluded = false;
      const subject = c.orig.split(/\s+(?:while|waiting for|on my way to|after watching|while using)\s+/i)[0];
      if (hasAny(normalise(subject), NON_PATIENT)) excluded = true;
      if (!excluded) result.push(c);
    }
  }
  return result;
}

const DECLINES = [
  'pata nahi', 'pata nahin', 'nahi pata', 'yaad nahi', 'nahi bataungi', 'nahi batana', 'nahi bata sakti',
  'chhodiye', 'chhod dijiye', 'rehne do', 'rahne do', 'skip', 'मालूम नहीं',
  'पता नहीं', 'नहीं पता', 'याद नहीं', 'नहीं बताऊंगी', 'नहीं बताना', 'छोड़िए', 'छोड़ दीजिए', 'रहने दो',
  'தெரியாது', 'জানি না', 'माहीत नाही',
];

export function isDecline(norm: string): boolean {
  return hasAny(norm, DECLINES);
}

/** "I don't know what it is" describes the problem; it does not decline a topic. */
const WHAT_IT_IS = ['kya', 'kaisa', 'क्या', 'कैसा', 'என்ன', 'কী', 'काय'];

/**
 * Finds refusals inside an answer. Speech has no punctuation, so one clause may be a whole story:
 * only topic words within three words before the refusal are declined, and the rest is still read.
 */
function findDeclines(norm: string): { declined: string[]; found: boolean; rest: string } {
  const words = norm.split(' ');
  const declined = new Set<string>();
  let found = false;
  for (const phrase of DECLINES.map(n)) {
    const pw = phrase.split(' ');
    for (let i = 0; i + pw.length <= words.length; i++) {
      if (!pw.every((w, k) => words[i + k].startsWith(w))) continue;
      const end = i + pw.length;
      if (hasAny(words.slice(end, end + 3).join(' '), WHAT_IT_IS)) continue;
      found = true;
      const from = Math.max(0, i - 3);
      const window = words.slice(from, end).join(' ');
      const topics = BANK.filter((item) => item.topic_words.length && hasAny(window, item.topic_words));
      for (const item of topics) declined.add(item.id);
      // The refused topic is not read again as an answer.
      for (let k = topics.length ? from : i; k < end; k++) words[k] = '';
    }
  }
  return { declined: [...declined], found, rest: words.filter(Boolean).join(' ') };
}

// ---------- durations ----------

const NUMBER_WORDS: [string, string][] = [
  ['dedh', '1.5'], ['dhai', '2.5'], ['ek', '1'], ['do', '2'], ['teen', '3'], ['char', '4'], ['chaar', '4'], ['paanch', '5'],
  ['panch', '5'], ['chhe', '6'], ['che', '6'], ['saat', '7'], ['aath', '8'], ['nau', '9'], ['das', '10'], ['kuch', 'few'], ['kai', 'many'],
  ['one', '1'], ['two', '2'], ['three', '3'], ['four', '4'], ['five', '5'], ['a few', 'few'], ['few', 'few'],
  ['डेढ़', '1.5'], ['ढाई', '2.5'], ['एक', '1'], ['दो', '2'], ['तीन', '3'], ['चार', '4'], ['पांच', '5'], ['पाँच', '5'], ['छह', '6'],
  ['छः', '6'], ['सात', '7'], ['आठ', '8'], ['नौ', '9'], ['दस', '10'], ['कुछ', 'few'], ['कई', 'many'],
  ['ஒரு', '1'], ['ஒன்று', '1'], ['இரண்டு', '2'], ['ரெண்டு', '2'], ['மூன்று', '3'], ['மூணு', '3'], ['நான்கு', '4'], ['ஐந்து', '5'],
  ['দুই', '2'], ['দু', '2'], ['তিন', '3'], ['চার', '4'], ['পাঁচ', '5'], ['এক', '1'],
  ['दोन', '2'], ['पाच', '5'],
];
const UNIT_WORDS: [string, DurationUnit][] = [
  ['din', 'day'], ['dino', 'day'], ['dinon', 'day'], ['day', 'day'], ['days', 'day'],
  ['hafta', 'week'], ['hafte', 'week'], ['hafton', 'week'], ['hapta', 'week'], ['hapte', 'week'], ['saptah', 'week'], ['week', 'week'], ['weeks', 'week'],
  ['mahina', 'month'], ['mahine', 'month'], ['mahino', 'month'], ['mahinon', 'month'], ['month', 'month'], ['months', 'month'],
  ['saal', 'year'], ['saalon', 'year'], ['baras', 'year'], ['year', 'year'], ['years', 'year'], ['varsh', 'year'],
  ['दिन', 'day'], ['दिनों', 'day'], ['हफ्ता', 'week'], ['हफ़्ता', 'week'], ['हफ्ते', 'week'], ['हफ़्ते', 'week'], ['हफ्तों', 'week'], ['सप्ताह', 'week'],
  ['महीना', 'month'], ['महीने', 'month'], ['महीनों', 'month'], ['साल', 'year'], ['सालों', 'year'], ['वर्ष', 'year'],
  ['நாள்', 'day'], ['நாட்கள்', 'day'], ['வாரம்', 'week'], ['வாரமா', 'week'], ['மாதம்', 'month'], ['மாசமா', 'month'],
  ['দিন', 'day'], ['সপ্তাহ', 'week'], ['মাস', 'month'], ['বছর', 'year'],
  // "for N days" as one word, as the speech service writes it
  ['நாட்களாக', 'day'], ['நாளாக', 'day'], ['வாரமாக', 'week'], ['வாரங்களாக', 'week'], ['மாதமாக', 'month'], ['மாதங்களாக', 'month'], ['வருடங்களாக', 'year'],
  ['दिवसांपासून', 'day'], ['दिवसांपासुन', 'day'], ['आठवड्यांपासून', 'week'], ['महिन्यांपासून', 'month'], ['वर्षांपासून', 'year'],
  ['दिवस', 'day'], ['आठवडा', 'week'], ['आठवडे', 'week'], ['महिना', 'month'], ['महिने', 'month'], ['वर्ष', 'year'],
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NUM_MAP = new Map(NUMBER_WORDS.map(([w, v]) => [n(w), v]));
const UNIT_MAP = new Map(UNIT_WORDS.map(([w, u]) => [n(w), u]));
const DURATION_RE = new RegExp(
  `(?:^| )(\\d+(?:\\.\\d)?|${[...NUM_MAP.keys()].sort((a, b) => b.length - a.length).map(escape).join('|')}) (${[...UNIT_MAP.keys()]
    .sort((a, b) => b.length - a.length)
    .map(escape)
    .join('|')})(?= |$)`,
  'g',
);
const SINCE_YESTERDAY = ['kal se', 'कल से', 'yesterday'];
/** "Two months ago" about her last period is not how long the problem has lasted. */
const LAST_PERIOD = ['pichli baar mahina', 'pichla mahina', 'pichhla mahina', 'last period', 'mahina aaya tha', 'pehle aaya', 'पिछली बार महीना', 'पिछला महीना', 'महीना आया था', 'पहले आया'];

/** "mahine bhar se": a whole month. Not "din bhar", which means all day. */
const WHOLE_RE = new RegExp(
  `(?:^| )(${[...UNIT_MAP.keys()]
    .filter((w) => UNIT_MAP.get(w) !== 'day')
    .sort((a, b) => b.length - a.length)
    .map(escape)
    .join('|')}) (?:${[n('bhar'), n('भर')].map(escape).join('|')}) (?:${[n('se'), n('से')].map(escape).join('|')})(?= |$)`,
);

/** "meri umar 28 saal", "bachcha 2 saal ka hai": an age, not how long she has been ill. */
function isAge(before: string, after: string): boolean {
  const lead = before.trim().split(' ').slice(-3);
  if (lead.some((w) => ['umar', 'umr', 'age', 'bacha', 'bachcha', 'beta', 'beti', 'उम्र', 'बच्चा', 'बेटा', 'बेटी'].map(n).includes(w))) return true;
  const [next, then] = after.trim().split(' ');
  return next === n('old') || ([n('ka'), n('ki'), n('का'), n('की')].includes(next) && (!then || [n('hai'), n('hun'), n('hoon'), n('hu'), n('है'), n('हूं'), n('हूँ')].includes(then)));
}

function findDuration(clause: string): { duration?: Duration; rest: string } {
  let rest = clause;
  let found: Duration | undefined;
  for (const m of clause.matchAll(DURATION_RE)) {
    const start = m.index + (m[0].startsWith(' ') ? 1 : 0);
    const end = m.index + m[0].length;
    rest = blank(rest, start, end - start);
    if (negatedAfter(clause, end)) continue;
    if (UNIT_MAP.get(m[2]) === 'year' && isAge(clause.slice(0, start), clause.slice(end))) continue;
    const num = NUM_MAP.get(m[1]) ?? m[1];
    const unit = UNIT_MAP.get(m[2]);
    if (unit) found = { n: num, unit };
  }
  const whole = found ? undefined : UNIT_MAP.get(clause.match(WHOLE_RE)?.[1] ?? '');
  if (whole) found = { n: '1', unit: whole };
  if (!found && hasAny(clause, SINCE_YESTERDAY)) found = { n: 'yesterday', unit: 'day' };
  return { duration: found, rest };
}

/** Replaces each "number unit" pair in her own words (e.g. "दो दिन") with `words`. Punctuation is kept. */
export function replaceDuration(orig: string, words: string, current: Duration): string {
  const tokens = orig.split(/(\s+)/);
  const isNum = (t: string) => /^\d+(\.\d)?$/.test(n(t)) || NUM_MAP.has(n(t));
  const pairs: number[] = [];
  for (let i = 0; i < tokens.length - 2; i += 2) if (isNum(tokens[i]) && UNIT_MAP.has(n(tokens[i + 2]))) pairs.push(i);
  // With two lengths of time we cannot tell which she corrected; with the right one there is nothing to do.
  if (pairs.length !== 1) return orig;
  const [i] = pairs;
  const unit = tokens[i + 2];
  if ((NUM_MAP.get(n(tokens[i])) ?? n(tokens[i])) === current.n && UNIT_MAP.get(n(unit)) === current.unit) return orig;
  tokens.splice(i, 3, words + (unit.match(/[.,!?।]+$/)?.[0] ?? ''));
  return tokens.join('');
}

// ---------- glossary ----------

const VARIANTS = GLOSSARY.flatMap((entry) =>
  entry.variants.map((variant) => ({ entry, variant: n(variant), prefix: entry.lang !== 'hi' })),
).sort((a, b) => b.variant.length - a.variant.length);

const URINE_WORDS = ['peshab', 'pesab', 'urine', 'पेशाब', 'मूत्र'];

/** Single words long enough that one wrong letter still points to one entry. */
const FUZZY = VARIANTS.filter((v) => v.entry.lang === 'hi' && !v.variant.includes(' ') && v.variant.length >= 5);

/** True when the words differ by exactly one inserted, dropped or changed letter. */
function oneApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const skipA = a.length >= b.length ? 1 : 0;
  const skipB = b.length >= a.length ? 1 : 0;
  return a.slice(i + skipA) === b.slice(i + skipB);
}

/** "pet mein BAHUT dard": a how-bad word inside a pain phrase must not hide the phrase. */
const alternatives = (words: string[]) => words.map((w) => escape(n(w))).join('|');
const INSIDE_PHRASE = new RegExp(
  `(?<= (?:${alternatives(['mein', 'me', 'में'])}) )(?:(?:${alternatives(['bahut', 'bohot', 'bahot', 'zyada', 'kafi', 'thoda', 'thodi', 'halka', 'tez', 'बहुत', 'ज़्यादा', 'काफ़ी', 'थोड़ा', 'थोड़ी', 'हल्का', 'तेज़'])}) )+(?=(?:${alternatives(['dard', 'pain', 'दर्द', 'पेन'])})(?: |$))`,
  'g',
);

// Only particles and intensity words can intervene between the site and the itch.
// A different body part or complaint breaks the association.
const ITCH_SITE = alternatives(['neeche', 'नीचे', 'वहाँ', 'wahan', 'उधर', 'udhar', 'योनि', 'yoni', 'vagina', 'vaginal area', 'private area', 'private parts', 'private part', 'प्राइवेट पार्ट', 'निजी अंग', 'जननांग']);
const SITE_PARTICLE = alternatives(['ki taraf', 'की तरफ', 'me', 'mein', 'pe', 'par', 'ki', 'bhi', 'bahut', 'bohot', 'zyada', 'thodi', 'में', 'पर', 'की', 'भी', 'बहुत', 'ज़्यादा', 'थोड़ी']);
const BEFORE_ITCH = new RegExp(`(?:^| )(${ITCH_SITE})(?: (?:${SITE_PARTICLE}))* $`);
const AFTER_ITCH = new RegExp(`^ (?:in (?:the |my )?|around (?:the |my )?)(${ITCH_SITE})(?: |$)`);
const BELOW_BODY_PART = /(?:^| )(?:ke|के|(?:ghutne|pet|kamar|gardan|घुटने|पेट|कमर|गर्दन) (?:se|से))$/;

/** A recognition endpoint can land in the middle of “aur niche ... khujli”. */
export function joinSpeechChunks(previous: string, next: string): string {
  const last = splitClauses(previous).at(-1);
  const nextWords = normalise(next);
  const continuesSite = last && BEFORE_ITCH.exec(last.norm + ' ')?.index === 0
    && GLOSSARY_BY_ID.get('itch')?.variants.some(v => positions(nextWords, v)[0] === 0);
  return previous + (continuesSite ? ' ' : ', ') + next;
}

function findTerms(clause: string): { hits: TermHit[]; rest: string } {
  const lifted: string[] = [];
  let rest = ` ${clause}`.replace(INSIDE_PHRASE, (words) => (lifted.push(words.trim()), '')).slice(1);
  const hits: TermHit[] = [];
  for (const { entry, variant, prefix } of VARIANTS) {
    if (entry.needs && !hasAny(clause, entry.needs)) continue;
    for (const pos of positions(rest, variant, prefix)) {
      // Skip if the span was already taken by a longer phrase.
      if (rest.slice(pos, pos + variant.length).trim() !== variant) continue;
      let id = entry.id;
      let start = pos;
      let end = pos + variant.length;
      if (id === 'itch') {
        const site = BEFORE_ITCH.exec(rest.slice(0, pos));
        if (site && !BELOW_BODY_PART.test(rest.slice(0, site.index).trimEnd())) {
          id = 'genital_itch';
          start = site.index;
        }
        const after = AFTER_ITCH.exec(rest.slice(end));
        if (after) {
          id = 'genital_itch';
          end += after[0].trimEnd().length;
        }
      } else if (id === 'genital_itch' && BELOW_BODY_PART.test(rest.slice(0, pos).trimEnd())) {
        continue; // "ghutne ke neeche khujli" gives a different site.
      }
      const negated = negatedAfter(rest, end) || negatedBefore(rest, start);
      rest = blank(rest, pos, variant.length);
      if (id === 'burning' && hasAny(clause, URINE_WORDS)) id = 'burning_urine';
      if (!hits.some((h) => h.id === id)) hits.push({ id, negated });
    }
  }
  // Misheard words, only where nothing matched exactly. The first letter may differ (खुजली / कुजली).
  for (const word of rest.split(' ')) {
    if (word.length < 5) continue;
    const near = FUZZY.find((v) => oneApart(word, v.variant));
    if (!near) continue;
    const pos = positions(rest, word)[0];
    if (pos === undefined) continue;
    const negated = negatedAfter(rest, pos + word.length) || negatedBefore(rest, pos);
    rest = blank(rest, pos, word.length);
    if (!hits.some((h) => h.id === near.entry.id)) hits.push({ id: near.entry.id, negated, fuzzy: true });
  }
  // The lifted words are still hers: how bad is read from what is left over.
  return { hits, rest: [rest, ...lifted].join(' ') };
}

/** How bad her words say it is, or nothing when they do not say. */
export function readSeverity(text: string): Severity | undefined {
  const t = normalise(text);
  if (hasAny(t, SEVERITY_BLOCK)) return undefined;
  let found: Severity | undefined;
  for (const [level, words] of SEVERITY) if (affirmed(t, words, false)) found = level;
  return found;
}

// ---------- slot extractors ----------

type Rule = { phrases: string[]; answer_en: string; sentence_en: string; say: string };

const SEVERITY: [Severity, string[]][] = [
  ['Mild', ['thoda', 'thodi', 'thora', 'halka', 'halki', 'zara sa', 'mild', 'slight', 'थोड़ा', 'थोड़ी', 'हल्का', 'हल्की']],
  ['Moderate', ['beech wali', 'beech mein', 'theek thaak', 'madhyam', 'बीच वाली', 'ठीक ठाक']],
  ['Severe', ['bahut', 'bohot', 'bahot', 'zyada', 'bardasht nahi', 'bahut tez', 'very', 'severe', 'unbearable', 'too much', 'बहुत', 'ज़्यादा', 'खूब', 'सहन नहीं']],
];
const SEVERITY_BLOCK = ['bahut din', 'bahut time', 'bahut samay', 'बहुत दिन', 'बहुत समय'];

const RULES: Record<string, Rule[]> = {
  C5: [
    { phrases: ['badh raha', 'badh rahi', 'badh gaya', 'badh gayi', 'badhta ja', 'badhti ja', 'zyada ho raha', 'zyada ho rahi', 'bigad', 'getting worse', 'बढ़ रहा', 'बढ़ रही', 'बढ़ गया', 'बढ़ गई', 'बढ़ता', 'ज़्यादा हो रहा'],
      answer_en: 'Getting worse', sentence_en: 'Getting worse.', say: 'यह बढ़ रहा है' },
    { phrases: ['kam ho raha', 'kam ho rahi', 'kam hua', 'ghat raha', 'theek ho raha', 'getting better', 'कम हो रहा', 'कम हो रही', 'कम हुआ', 'घट रहा'],
      answer_en: 'Getting better', sentence_en: 'Getting better.', say: 'यह कम हो रहा है' },
    { phrases: ['waisa hi', 'vaisa hi', 'waise hi', 'same hai', 'utna hi', 'वैसा ही', 'वैसे ही', 'उतना ही'],
      answer_en: 'About the same', sentence_en: 'About the same over time.', say: 'यह वैसा ही है' },
  ],
  C7: [
    { phrases: ['kuch nahi kiya', 'koi dawa nahi li', 'koi ilaaj nahi', 'dawa nahi li', 'कुछ नहीं किया', 'कोई दवा नहीं', 'दवा नहीं ली'],
      answer_en: 'Nothing tried yet', sentence_en: 'Has not tried any treatment.', say: 'आपने अभी कोई इलाज नहीं लिया' },
    { phrases: ['ghar ka ilaaj', 'ghar ka nuskha', 'gharelu', 'nuskha', 'desi ilaaj', 'ghar pe ilaaj', 'home remedy', 'घर का इलाज', 'घरेलू', 'नुस्खा', 'देसी इलाज'],
      answer_en: 'Home remedy', sentence_en: 'Has tried a home remedy.', say: 'आपने घर का इलाज करके देखा है' },
    { phrases: ['dawa li', 'dawai li', 'goli li', 'dawa kha', 'dawai kha', 'goli kha', 'medicine li', 'cream lagayi', 'cream lagai', 'दवा ली', 'दवाई ली', 'गोली ली', 'दवा खाई', 'गोली खाई', 'क्रीम लगाई'],
      answer_en: 'Took medicine', sentence_en: 'Has taken some medicine for it.', say: 'आपने इसके लिए दवा ली है' },
  ],
  C8: [
    { phrases: ['nahi dikhaya', 'kisi ko nahi dikhaya', 'नहीं दिखाया'],
      answer_en: 'No', sentence_en: 'Has not seen a doctor for it.', say: 'आपने अभी डॉक्टर को नहीं दिखाया' },
    { phrases: ['doctor ko dikhaya', 'daktar ko dikhaya', 'doctor ke paas gayi', 'dikhaya tha', 'डॉक्टर को दिखाया', 'दिखाया था'],
      answer_en: 'Yes', sentence_en: 'Has seen a doctor for it before.', say: 'आपने पहले डॉक्टर को दिखाया है' },
  ],
  P2: [
    { phrases: ['lagataar', 'hamesha', 'har samay', 'लगातार', 'हमेशा', 'हर समय'],
      answer_en: 'Constant', sentence_en: 'The pain is constant.', say: 'दर्द लगातार रहता है' },
    { phrases: ['aata jaata', 'kabhi kabhi', 'aata jata', 'आता जाता', 'कभी कभी'],
      answer_en: 'Comes and goes', sentence_en: 'The pain comes and goes.', say: 'दर्द आता-जाता है' },
  ],
  M4: [
    { phrases: ['time par nahi', 'time pe nahi', 'aage peeche', 'टाइम पर नहीं', 'आगे पीछे'],
      answer_en: 'Irregular', sentence_en: 'Periods are irregular.', say: 'महीना आगे-पीछे होता है' },
    { phrases: ['time par aata', 'time pe aata', 'टाइम पर आता'],
      answer_en: 'Regular', sentence_en: 'Periods are regular.', say: 'महीना टाइम पर आता है' },
  ],
  B3: [
    { phrases: ['garbh se nahi', 'pregnant nahi', 'pet se nahi', 'गर्भ से नहीं', 'पेट से नहीं'],
      answer_en: 'Not pregnant', sentence_en: 'Not pregnant.', say: 'आप गर्भ से नहीं हैं' },
  ],
  B2: [
    { phrases: ['mahine band', 'mahina band', 'mahwari band', 'मासिक बंद', 'महीने बंद', 'महीना बंद'],
      answer_en: 'Periods have stopped', sentence_en: 'Periods have stopped.', say: 'आपके महीने बंद हो गए हैं' },
  ],
  B7: [
    { phrases: ['koi bimari nahi', 'koi lambi bimari nahi', 'कोई बीमारी नहीं'],
      answer_en: 'None', sentence_en: 'No long-term illness.', say: 'आपको कोई लंबी बीमारी नहीं है' },
  ],
  B8: [
    { phrases: ['roz koi dawa nahi', 'koi dawa nahi leti', 'रोज़ कोई दवा नहीं', 'कोई दवा नहीं लेती'],
      answer_en: 'None', sentence_en: 'No regular medicines.', say: 'आप रोज़ कोई दवा नहीं लेतीं' },
  ],
  B9: [
    { phrases: ['allergy nahi', 'koi allergy nahi', 'एलर्जी नहीं', 'कोई एलर्जी नहीं'],
      answer_en: 'None known', sentence_en: 'No known allergies.', say: 'आपको कोई एलर्जी नहीं है' },
  ],
};

const COLOURS: { phrases: string[]; en: string; hi: string }[] = [
  { phrases: ['peela', 'peeli', 'peele', 'pila', 'pile', 'yellow', 'पीला', 'पीली', 'पीले', 'येलो'], en: 'Yellowish', hi: 'पीला-सा' },
  { phrases: ['hara', 'hari', 'green', 'हरा', 'हरी'], en: 'Greenish', hi: 'हरा-सा' },
  { phrases: ['bhura', 'bhuri', 'brown', 'भूरा', 'भूरी'], en: 'Brownish', hi: 'भूरा-सा' },
  { phrases: ['dahi jaisa', 'दही जैसा'], en: 'White, curd-like', hi: 'दही जैसा' },
  { phrases: ['safed', 'white', 'सफ़ेद'], en: 'White', hi: 'सफ़ेद' },
  { phrases: ['hare', 'हरे'], en: 'Greenish', hi: 'हरा-सा' },
  { phrases: ['bhure', 'भूरे'], en: 'Brownish', hi: 'भूरा-सा' },
];

const ILLNESSES: [string[], string, string][] = [
  [['sugar', 'diabetes', 'शुगर', 'डायबिटीज'], 'diabetes (sugar)', 'शुगर'],
  [['bp', 'blood pressure', 'बीपी', 'ब्लड प्रेशर'], 'blood pressure', 'बीपी'],
  [['thyroid', 'थायराइड'], 'thyroid', 'थायराइड'],
  [['asthma', 'dama', 'दमा'], 'asthma', 'दमा'],
];

/** Items whose answer is best kept in her own words. Words, when matched, mark the item covered. */
const QUOTE_ITEMS: Record<string, string[]> = {
  C6: ['se aaram', 'aaram milta', 'aaram milti', 'se badhta', 'se badhti', 'se zyada hota', 'से आराम', 'आराम मिलता', 'से बढ़ता'],
  B2: ['pichla mahina', 'pichhla mahina', 'pichli baar mahina', 'last period', 'mahina aaya tha', 'पिछला महीना', 'पिछली बार', 'महीना आया था'],
  B6: ['copper t', 'mala d', 'garbh rokne', 'nasbandi', 'condom', 'कॉपर टी', 'नसबंदी', 'गर्भ रोकने'],
  B8: ['roz dawa', 'roz ki dawa', 'rozana dawa', 'roz goli', 'रोज़ दवा', 'रोज़ की दवा', 'रोज़ गोली'],
  B9: ['allergy', 'एलर्जी'],
  S1: ['sambandh', 'संबंध', 'sexual contact'],
};

const DISCHARGE_CONTEXT = ['pani', 'paani', 'discharge', 'rang', 'पानी', 'रंग'];
const AMOUNT: { phrases: string[]; en: string; hi: string }[] = [
  { phrases: ['bahut aata', 'zyada aata', 'bahut aa raha', 'zyada aa raha', 'बहुत आता', 'ज़्यादा आता'], en: 'A lot', hi: 'पानी ज़्यादा आता है' },
  { phrases: ['thoda aata', 'kam aata', 'थोड़ा आता', 'कम आता'], en: 'A little', hi: 'पानी थोड़ा आता है' },
];

/** A topic she mentioned in words the phrase list cannot translate: her words are kept only for the read-back to her. */
function quoteSlot(id: string, orig: string): Slot {
  const label = BANK_BY_ID.get(id)?.label_en.toLowerCase() ?? 'something';
  return { status: 'covered', answer_en: NOT_UNDERSTOOD.mentioned, sentence_en: `Mentioned ${label}; not understood, ask her.`, say: orig, sayLang: 'any' };
}

/** What the doctor reads where the phrase list did not understand her. English only. */
export const NOT_UNDERSTOOD = {
  mentioned: 'Mentioned, not understood: ask her',
  answered: 'Answered, not understood: ask her',
  problem: 'Not understood: ask her',
};

/** Extracts everything one utterance says. `known` are modules picked by earlier utterances. */
export function extract(text: string, known: readonly string[] = []): Extraction {
  const out: Extraction = { slots: {}, terms: [], modules: [], flags: [], details: {} };
  const clauses = patientClauses(text);
  for (const c of splitClauses(text)) {
    if (hasAny(c.norm, ['pati ko', 'पति को', 'my husband has']) && findTerms(c.norm).hits.length) out.slots.S1 = quoteSlot('S1', c.orig);
  }
  const modules = new Set(known);
  const rests: { clause: Clause; rest: string }[] = [];

  for (const whole of clauses) {
    const dec = findDeclines(whole.norm);
    if (dec.found) out.declined = true;
    for (const id of dec.declined) out.slots[id] = { status: 'did_not_share', answer_en: '' };
    if (!dec.rest) continue;
    const clause = { orig: whole.orig, norm: dec.rest };
    const d = findDuration(clause.norm);
    if (d.duration && !hasAny(clause.norm, LAST_PERIOD)) out.duration = d.duration;
    const t = findTerms(d.rest);
    const owners = t.hits.filter(h => !h.negated);
    if (owners.length === 1) {
      const owner = owners[0].id;
      const since = hasAny(clause.norm, LAST_PERIOD) ? undefined : d.duration;
      const severity = hasAny(clause.norm, SEVERITY_BLOCK) ? undefined : readSeverity(t.rest);
      out.details[owner] = { ...out.details[owner], ...(since && { since }), ...(severity && { severity }) };
    }
    for (const hit of t.hits) {
      if (!out.terms.some((h) => h.id === hit.id)) out.terms.push(hit);
      const entry = GLOSSARY_BY_ID.get(hit.id);
      if (entry?.module && !hit.negated) modules.add(entry.module);
    }
    rests.push({ clause, rest: t.rest });
  }

  const hasSymptom = out.terms.some((h) => !h.negated);
  for (const { clause, rest } of rests) {
    const c = clause.norm;
    if (hasSymptom || hasAny(c, ['takleef', 'pareshani', 'तकलीफ', 'परेशानी'])) {
      if (!hasAny(c, SEVERITY_BLOCK)) {
        for (const [level, words] of SEVERITY) if (affirmed(rest, words, false)) out.severity = level;
      }
    }
    for (const [id, rules] of Object.entries(RULES)) {
      const rule = rules.find((r) => affirmed(c, r.phrases));
      if (rule) out.slots[id] = { status: 'covered', answer_en: rule.answer_en, sentence_en: rule.sentence_en, say: rule.say, sayLang: 'hi' };
    }
    const discharge = modules.has('discharge');
    if (discharge && hasAny(c, DISCHARGE_CONTEXT)) {
      const colour = COLOURS.find((col) => affirmed(rest, col.phrases, false));
      if (colour) {
        out.slots.D1 = { status: 'covered', answer_en: colour.en, sentence_en: `Discharge is ${colour.en.toLowerCase()}.`, say: `पानी ${colour.hi} है`, sayLang: 'hi' };
      }
      const amount = AMOUNT.find((a) => hasAny(c, a.phrases));
      if (amount) out.slots.D3 = { status: 'covered', answer_en: amount.en, sentence_en: `Amount: ${amount.en.toLowerCase()}.`, say: amount.hi, sayLang: 'hi' };
    }
    const ill = ILLNESSES.filter(([words]) => affirmed(c, words, false));
    if (ill.length && !out.slots.B7) {
      out.slots.B7 = {
        status: 'covered',
        answer_en: ill.map((i) => i[1]).join(', '),
        sentence_en: `Has ${ill.map((i) => i[1]).join(' and ')}.`,
        say: `आपको ${ill.map((i) => i[2]).join(' और ')} है`,
        sayLang: 'hi',
      };
    }
    for (const [id, words] of Object.entries(QUOTE_ITEMS)) {
      if (out.slots[id]) continue;
      if (hasAny(c, words)) out.slots[id] = quoteSlot(id, clause.orig);
    }
  }

  for (const flag of FLAGS) {
    if (flag.all_of.every((group) => clauses.some(c => affirmed(c.norm, group)))) out.flags.push(flag.id);
  }
  out.modules = [...modules].filter((m) => !known.includes(m));
  return out;
}

export function flagReason(id: string): string {
  return FLAGS.find((f) => f.id === id)?.reason_en ?? id;
}

// ---------- intent helpers used by the machine ----------

const YES = ['haan', 'han', 'ha', 'haa', 'ji', 'ji haan', 'haanji', 'hanji', 'yes', 'yeah', 'yep', 'send it', 'go ahead', 'ok', 'okay', 'theek hai', 'thik hai', 'bilkul', 'bhej do', 'bhej dijiye', 'akeli hoon', 'akeli hu', 'sahi hai',
  'bhej dein', 'bhej den', 'doctor ko bhej', 'भेज दें', 'भेज दीजिये', 'भेज देना', 'डॉक्टर को भेज',
  'हाँ', 'हां', 'जी', 'जी हाँ', 'ठीक है', 'बिल्कुल', 'भेज दो', 'भेज दीजिए', 'अकेली हूँ', 'सही है',
  'ஆமா', 'ஆம்', 'ஆமாம்', 'சரி', 'হ্যাঁ', 'হাঁ', 'ঠিক আছে', 'हो', 'होय', 'बरोबर'];
const NO = ['nahi', 'nahin', 'nai', 'na', 'no', 'mat bhejo', 'मत भेजो', 'मत भेजिए', 'नहीं', 'नही', 'ना', 'மாட்டேன்', 'இல்லை', 'இல்லே', 'না', 'নেই', 'नाही', 'नको'];

function startsWithAny(norm: string, words: readonly string[]): boolean {
  return words.some((w) => {
    const p = n(w);
    return norm === p || norm.startsWith(`${p} `);
  });
}

/** "ji nahi" is a no: the polite "ji" says nothing either way. */
const withoutPoliteness = (norm: string) => norm.replace(new RegExp(`^(?:(?:${n('ji')}|${n('जी')}) )+`), '');

export function isYes(text: string): boolean {
  const t = normalise(text);
  if (startsWithAny(withoutPoliteness(t), NO)) return false;
  return startsWithAny(t, YES);
}

// Only an affirmative or an explicit instruction to send answers the disclosure question.
const AFFIRM = ['haan', 'han', 'ha', 'haa', 'haanji', 'hanji', 'ji haan', 'हाँ', 'जी हाँ', 'yes', 'yeah', 'yep',
  'ஆமா', 'ஆம்', 'ஆமாம்', 'হ্যাঁ', 'হাঁ', 'हो', 'होय', 'అవును', 'ಹೌದು', 'അതെ', 'હા', 'ਹਾਂ'];
const SEND = ['send', 'send it', 'send it now', 'send it to the doctor', 'send kar do', 'bhej do', 'bhejo', 'bhej dijiye',
  'bhej dein', 'bhej den', 'bhej dena', 'doctor ko bhej do', 'भेज दो', 'भेज दीजिए', 'भेज दीजिये', 'भेज दें', 'भेज देना',
  'அனுப்புங்கள்', 'அனுப்பலாம்', 'পাঠান', 'পাঠিয়ে দিন', 'পাঠাও', 'पाठवा', 'पाठवून द्या', 'పంపండి', 'ಕಳುಹಿಸಿ', 'അയക്കൂ', 'મોકલો', 'ਭੇਜੋ'];
const COURTESY = ['please', 'ji', 'जी', 'theek hai', 'ठीक है', 'yahi', 'यही', 'aap', 'సరే'];
const consentForms = new Set([...AFFIRM, ...SEND, ...AFFIRM.flatMap(yes => [
  ...SEND.map(send => yes + ' ' + send), yes + ' that is correct', yes + ' बरोबर आहे',
])].map(normalise));

export function isConsent(text: string): boolean {
  if (/[?？]/.test(text)) return false;
  let reply = normalise(text.replace(/(dijiye|do|दीजिए|दो)\s+(na|ना)\s*[.!।]?\s*$/i, '$1'));
  if (hasNegation(reply)) return false;
  for (const word of COURTESY) reply = (' ' + reply + ' ').split(' ' + n(word) + ' ').join(' ').trim();
  return consentForms.has(reply);
}

/** True when a negating word appears anywhere in what was said. */
export function hasNegation(text: string): boolean {
  return hasWord(normalise(text), NEGATIONS);
}

export function isNo(text: string): boolean {
  return startsWithAny(withoutPoliteness(normalise(text)), NO);
}

/** True when the rules find anything in it: a complaint, a topic answer, a length of time, how bad, a red flag. */
export function saysSomething(text: string): boolean {
  const ex = extract(text);
  return ex.terms.length > 0 || Object.keys(ex.slots).length > 0 || Boolean(ex.duration) || Boolean(ex.severity) || ex.flags.length > 0;
}

/** A complaint in it: a symptom, how long, or a red flag. Not a topic word alone ("pati" names a topic, not a problem). */
export function describesComplaint(text: string): boolean {
  const ex = extract(text);
  return ex.terms.some((t) => !t.negated) || ex.flags.length > 0 || hasAny(normalise(text), ['neend nahi', 'नींद नहीं']);
}

// ---------- "are you alone?" ----------

/** Nobody is with her. Checked first: these start with a "no" but mean she is alone. */
const NOBODY = ['koi nahi', 'koi bhi nahi', 'koi saath nahi', 'koi saath mein nahi', 'nobody', 'no one', 'noone', 'कोई नहीं', 'कोई भी नहीं', 'कोई साथ नहीं'];
/** Someone is with her. Checked before ALONE: "akeli nahi" holds "akeli", "not alone" holds "alone". */
const SOMEONE = ['akeli nahi', 'akela nahi', 'not alone', 'someone', 'somebody', 'koi hai', 'saath mein', 'saath me', 'अकेली नहीं', 'अकेला नहीं', 'कोई है', 'साथ में'];
const ALONE = ['akeli', 'akela', 'alone', 'अकेली', 'अकेला'];

/** Her answer to "are you alone?": what she says about who is there wins over a leading yes or no. */
export function aloneAnswer(text: string): 'alone' | 'not_alone' | 'unclear' {
  const t = normalise(text);
  if (hasAny(t, NOBODY)) return 'alone';
  if (hasAny(t, SOMEONE)) return 'not_alone';
  if (hasAny(t, ALONE)) return 'alone';
  if (!/[?？]/.test(text) && YES.some(w => n(w) === t)) return 'alone';
  if (isNo(text)) return 'not_alone';
  return 'unclear';
}

// ---------- "yes, but" at the read-back ----------

const BUT = ['lekin', 'par', 'magar', 'but', 'however', 'parantu', 'लेकिन', 'पर', 'मगर', 'परंतु', 'ஆனால்', 'কিন্তু', 'पण'];
const YES_BUT_LEAD = /^\s*(haan|han|haa|ha|ji|yes|हाँ|हां|जी)[\s,.।]+((lekin|par|magar|but|लेकिन|पर|मगर)[\s,.।]+)?/i;

/** A yes that carries a correction: "haan lekin do mahine se hai", "haan, teen din se". Not consent yet. */
export function yesWithCorrection(text: string): boolean {
  const words = normalise(text).split(' ');
  return BUT.some((b) => words.includes(normalise(b))) || saysSomething(text);
}

/** The correction itself, without the "haan, lekin" in front of it. */
export function withoutYesLead(text: string): string {
  return text.replace(YES_BUT_LEAD, '');
}

export function wordCount(text: string): number {
  return normalise(text).split(' ').filter(Boolean).length;
}

