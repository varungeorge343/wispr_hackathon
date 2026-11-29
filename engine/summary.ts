// Dev A: builds the brief (both summaries, terms, coverage) from what she said, and applies her edits.
// Everything is re-derived from the utterances on each call, so edits and corrections stay consistent.
import type { BriefInput, CoverageItem, Term } from '../shared/types';
import {
  BANK,
  BANK_BY_ID,
  GLOSSARY_BY_ID,
  type Duration,
  type GlossaryEntry,
  type Lang,
  type Severity,
  type Slot,
  extract,
  NOT_UNDERSTOOD,
  flagReason,
  hasAny,
  normalise,
  replaceDuration,
} from './extract';
import script from './script.json';

/** What the patient view holds in page memory during one intake. Never stored. */
export interface IntakeData {
  lang: Lang;
  utterances: string[];
  removedItems: string[];
  removedTerms: string[];
  /** The brief already sent, when she adds something later (scenario H). */
  prior?: BriefInput;
  /** Which follow-up topics each answer was given to (index into utterances). */
  answers?: { index: number; itemIds: string[] }[];
}

export function emptyIntake(lang: Lang, prior?: BriefInput): IntakeData {
  return { lang, utterances: [], removedItems: [], removedTerms: [], prior };
}

export interface Derived {
  slots: Record<string, Slot>;
  terms: GlossaryEntry[];
  negatedTerms: GlossaryEntry[];
  modules: Set<string>;
  flags: string[];
  duration?: Duration;
  severity?: Severity;
}

const HEALTH_FILLS_SAY: Record<string, (says: string[]) => string> = {
  U1: () => 'पेशाब में जलन होती है',
  U2: () => 'पेशाब बार-बार आता है',
  B2: (s) => `${s.join(' और ')}`,
  B3: () => 'आप गर्भ से हैं',
};

function lowerFirst(s: string) {
  return s.charAt(0).toLowerCase() + s.slice(1);
}
function upperFirst(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function joinList(items: string[], and: string): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${and} ${items[items.length - 1]}`;
}
/** The doctor reads clinical terms in English; her phrase stays in the term list. */
function tagged(entry: GlossaryEntry): string {
  return entry.clinical_term;
}
function sayOf(entry: GlossaryEntry, lang: Lang): string {
  return entry.say[lang] ?? entry.say.hi ?? entry.phrase;
}

export function derive(data: IntakeData): Derived {
  const slots: Record<string, Slot> = {};
  const positive = new Map<string, GlossaryEntry>();
  const negated = new Map<string, GlossaryEntry>();
  const modules = new Set<string>();
  const flags = new Set<string>();
  let duration: Duration | undefined;
  let severity: Severity | undefined;

  const extractions = data.utterances.map(() => ({ understood: false, declined: false }));
  data.utterances.forEach((utterance, index) => {
    const ex = extract(utterance, [...modules]);
    const understood = Object.values(ex.slots).some((s) => s.status === 'covered') || ex.terms.length > 0 || Boolean(ex.duration || ex.severity);
    extractions[index] = { understood, declined: Boolean(ex.declined) };
    for (const [id, slot] of Object.entries(ex.slots)) {
      // Never downgrade something she answered to "did not share".
      if (slot.status === 'did_not_share' && slots[id]?.status === 'covered') continue;
      slots[id] = slot;
    }
    for (const hit of ex.terms) {
      const entry = GLOSSARY_BY_ID.get(hit.id);
      if (!entry || data.removedTerms.includes(entry.id)) continue;
      if (hit.negated) {
        if (!positive.has(entry.id)) negated.set(entry.id, entry);
      } else {
        positive.set(entry.id, entry);
        negated.delete(entry.id);
      }
    }
    for (const m of ex.modules) modules.add(m);
    for (const f of ex.flags) flags.add(f);
    if (ex.duration) duration = ex.duration;
    if (ex.severity) severity = ex.severity;
  });

  const terms = [...positive.values()];
  // Complaint modules come only from the terms she kept.
  const keptModules = new Set<string>();
  for (const t of terms) if (t.module) keptModules.add(t.module);

  // Slots filled by glossary terms.
  const fillers = new Map<string, GlossaryEntry[]>();
  for (const t of terms) for (const id of t.fills ?? []) fillers.set(id, [...(fillers.get(id) ?? []), t]);
  for (const [id, entries] of fillers) {
    if (slots[id]?.status === 'covered' && !['D4', 'C9', 'U1', 'U2', 'F2'].includes(id)) continue;
    const nonChief = entries.filter((e) => !e.chief);
    const says = nonChief.map((e) => sayOf(e, data.lang));
    const custom = HEALTH_FILLS_SAY[id];
    slots[id] = {
      status: 'covered',
      answer_en: upperFirst(entries.map((e) => e.clinical_term).join(', ')),
      sentence_en: nonChief.length ? `Also: ${joinList(nonChief.map(tagged), 'and')}.` : undefined,
      say: nonChief.length ? (custom ? custom(says) : `साथ में ${says.join(' और ')} भी है`) : undefined,
      sayLang: 'hi',
    };
  }
  for (const t of negated.values()) {
    for (const id of t.fills ?? []) {
      if (slots[id]) continue;
      slots[id] = {
        status: 'covered',
        answer_en: `No ${t.clinical_term}`,
        sentence_en: `No ${t.clinical_term}.`,
        say: `${sayOf(t, data.lang)} नहीं है`,
        sayLang: 'hi',
      };
    }
  }

  // Core items: what, since when, how bad.
  const chief = terms.filter((t) => t.chief);
  const what = chief.length ? chief : terms;
  if (what.length) {
    slots.C1 = { status: 'covered', answer_en: upperFirst(what.map((t) => t.clinical_term).join(', ')) };
  } else if (data.utterances.length && !slots.C1) {
    // Her words are kept for the read-back to her; the doctor reads English only.
    const first = data.utterances[0];
    slots.C1 = { status: 'covered', answer_en: NOT_UNDERSTOOD.problem, say: first, sayLang: 'any' };
  }
  if (duration) slots.C2 = { status: 'covered', answer_en: durationEn(duration) };
  if (severity) slots.C3 = { status: 'covered', answer_en: severity };

  // A follow-up answer that filled none of the topics asked is noted under those topics.
  for (const { index, itemIds } of data.answers ?? []) {
    const ex = extractions[index];
    if (!ex || itemIds.some((id) => slots[id])) continue;
    if (!ex.declined && ex.understood) continue; // she answered something else; these stay "Not asked"
    for (const id of itemIds) {
      slots[id] = ex.declined ? { status: 'did_not_share', answer_en: '' } : { status: 'covered', answer_en: NOT_UNDERSTOOD.answered };
    }
  }

  for (const id of data.removedItems) delete slots[id];
  return { slots, terms, negatedTerms: [...negated.values()], modules: keptModules, flags: [...flags], duration, severity };
}

// ---------- coverage ----------

/** Question-bank items that apply to what she described, in history-taking order. */
export function applicableIds(d: Derived): string[] {
  return BANK.filter((item) => {
    if (d.slots[item.id]) return true;
    if (item.applies_if) return item.applies_if.some((m) => d.modules.has(m));
    if (item.module === 'core' || item.module === 'background') return true;
    return d.modules.has(item.module);
  })
    .sort((a, b) => a.order - b.order)
    .map((item) => item.id);
}

export function coverageOf(data: IntakeData, d: Derived = derive(data)): CoverageItem[] {
  const ids = new Set(applicableIds(d));
  for (const id of data.removedItems) ids.add(id);
  for (const c of data.prior?.coverage ?? []) ids.add(c.item_id);
  const priorById = new Map((data.prior?.coverage ?? []).map((c) => [c.item_id, c]));
  return [...ids]
    .map((id) => BANK_BY_ID.get(id))
    .filter((item) => item !== undefined)
    .sort((a, b) => a.order - b.order)
    .map((item): CoverageItem => {
      const prior = priorById.get(item.id);
      if (data.removedItems.includes(item.id)) return { item_id: item.id, label_en: item.label_en, status: 'removed', answer: '' };
      if (prior && prior.status !== 'not_asked') return { ...prior, label_en: item.label_en };
      const slot = d.slots[item.id];
      if (!slot) return { item_id: item.id, label_en: item.label_en, status: 'not_asked', answer: '' };
      return { item_id: item.id, label_en: item.label_en, status: slot.status, answer: slot.status === 'covered' ? slot.answer_en : '' };
    });
}

// ---------- summaries ----------

type ScriptSummary = { lead: string; lead_no_symptoms: string; since: string; severity: Record<Severity, string>; quoted: string };
const SUMMARY = script.summary as unknown as Record<Lang, ScriptSummary> & {
  units: Record<string, Record<string, string>>;
  numbers_hi: Record<string, string>;
};

export function durationEn(d: Duration): string {
  if (d.n === 'yesterday') return 'since yesterday';
  if (d.n === 'few') return `a few ${d.unit}s`;
  if (d.n === 'many') return `many ${d.unit}s`;
  return `${d.n} ${d.unit}${d.n === '1' ? '' : 's'}`;
}

function durationSay(d: Duration, lang: Lang): string {
  if (d.n === 'yesterday') return lang === 'hi' ? 'कल से ' : '';
  const unit = SUMMARY.units[d.unit]?.[lang] ?? '';
  const num = lang === 'hi' ? (SUMMARY.numbers_hi[d.n] ?? d.n) : d.n === 'few' || d.n === 'many' ? '' : d.n;
  if (!num && lang !== 'hi') return '';
  return SUMMARY[lang].since.replace('{n}', num).replace('{unit}', unit);
}

/** "तीन दिन": the duration as number and unit only, to put into her own words. */
function durationWords(d: Duration, lang: Lang): string {
  if (d.n === 'yesterday' || d.n === 'few' || d.n === 'many') return '';
  const num = lang === 'hi' ? (SUMMARY.numbers_hi[d.n] ?? d.n) : d.n;
  return `${num} ${SUMMARY.units[d.unit]?.[lang] ?? ''}`.trim();
}

/** Her own words, with any duration she has since corrected put right. */
function quoteOf(text: string, d: Derived, lang: Lang): string {
  const words = d.duration ? durationWords(d.duration, lang) : '';
  return words ? replaceDuration(text, words) : text;
}

/** Items the lead sentence already says, or that never get their own sentence. */
const IN_LEAD = new Set(['C1', 'C2', 'C3']);

function orderedSlots(data: IntakeData, d: Derived): [string, Slot][] {
  return coverageOf(data, d)
    .filter((c) => c.status === 'covered' && !IN_LEAD.has(c.item_id) && d.slots[c.item_id])
    .map((c) => [c.item_id, d.slots[c.item_id]]);
}

export function patientSummary(data: IntakeData, d: Derived = derive(data)): string {
  const lang = data.lang;
  // "Safed paani" names the complaint whatever the colour, but reading it back beside "it is yellow" sounds wrong.
  const otherColour = d.slots.D1?.status === 'covered' && !d.slots.D1.answer_en.startsWith('White');
  const sayIn = (t: GlossaryEntry) => (otherColour && t.say_other_colour?.[lang]) || sayOf(t, lang);
  const tpl = SUMMARY[lang];
  const and = (script as { and: Record<string, string> }).and[lang];
  const chief = d.terms.filter((t) => t.chief);
  const parts: string[] = [];
  const dur = d.duration ? durationSay(d.duration, lang) : '';
  if (chief.length) {
    parts.push(tpl.lead.replace('{duration}', dur).replace('{symptoms}', joinList(chief.map(sayIn), and)));
  } else if (d.slots.C1?.sayLang === 'any' && d.slots.C1.say) {
    parts.push(tpl.quoted.replace('{text}', quoteOf(d.slots.C1.say, d, lang)));
  } else if (d.terms.length) {
    parts.push(tpl.lead.replace('{duration}', dur).replace('{symptoms}', joinList(d.terms.map(sayIn), and)));
  } else if (dur) {
    parts.push(tpl.lead_no_symptoms.replace('{duration}', dur));
  }
  if (d.severity && parts.length) parts[0] += `, ${tpl.severity[d.severity]}`;
  const seen = new Set<string>();
  for (const [, slot] of orderedSlots(data, d)) {
    if (!slot.say || seen.has(slot.say)) continue;
    seen.add(slot.say);
    if (slot.sayLang === 'any' || lang === 'hi') parts.push(slot.sayLang === 'any' ? tpl.quoted.replace('{text}', quoteOf(slot.say, d, lang)) : slot.say);
  }
  const fresh = parts.map((p) => p.trim().replace(/[।.]$/, '')).filter(Boolean);
  const stop = lang === 'hi' || lang === 'mr' ? '।' : lang === 'bn' ? '।' : '.';
  const text = fresh.length ? fresh.join(`${stop} `) + stop : '';
  if (data.prior) return [data.prior.summary_patient, text].filter(Boolean).join(' ');
  return text;
}

export function englishSummary(data: IntakeData, d: Derived = derive(data)): string {
  const chief = d.terms.filter((t) => t.chief);
  const sentences: string[] = [];
  const lead = chief.length ? joinList(chief.map(tagged), 'and') : d.terms.length ? joinList(d.terms.map(tagged), 'and') : '';
  if (lead) {
    const sev = d.severity ? `, ${lowerFirst(d.severity)}` : '';
    sentences.push(d.duration ? `For ${durationEn(d.duration)}: ${lead}${sev}.` : `${upperFirst(lead)}${sev}.`);
  } else if (d.slots.C1?.sayLang === 'any') {
    sentences.push('Her description was not understood by the phrase list: ask her what brings her in.');
    if (d.duration) sentences.push(`For ${durationEn(d.duration)}.`);
  } else if (d.duration) {
    sentences.push(`For ${durationEn(d.duration)}.`);
  }
  for (const [, slot] of orderedSlots(data, d)) {
    if (slot.sentence_en && !sentences.includes(slot.sentence_en)) sentences.push(slot.sentence_en);
  }
  const text = sentences.join(' ');
  if (data.prior) return [data.prior.summary_en, text ? `Added later: ${text}` : ''].filter(Boolean).join(' ');
  return text;
}

export function termsOf(data: IntakeData, d: Derived = derive(data)): Term[] {
  const out: Term[] = d.terms.map((t) => ({ her_phrase: t.phrase, clinical_term: t.clinical_term, confidence: t.confidence, source: 'dictionary' }));
  for (const t of data.prior?.terms ?? []) if (!out.some((o) => o.her_phrase === t.her_phrase)) out.unshift(t);
  return out;
}

const LANGUAGE_NAMES: Record<Lang, string> = { hi: 'Hindi', ta: 'Tamil', bn: 'Bengali', mr: 'Marathi' };
const ENGLISH_HINTS = ['problem', 'discharge', 'pain', 'period', 'doctor', 'medicine', 'white', 'burning', 'itching', 'yes', 'no', 'cream', 'allergy', 'pregnant'];

export function languageSpoken(data: IntakeData): string {
  const all = normalise(data.utterances.join(' '));
  const mixed = hasAny(all, ENGLISH_HINTS);
  return `${LANGUAGE_NAMES[data.lang]}${mixed ? ' (mixed with English)' : ''}`;
}

export function urgentReason(d: Derived): string | undefined {
  if (!d.flags.length) return undefined;
  let flags = d.flags;
  if (flags.includes('heavy_bleeding') && flags.includes('bleeding_dizzy')) {
    flags = flags.filter((f) => f !== 'heavy_bleeding' && f !== 'bleeding_dizzy');
    return joinList(['heavy bleeding with dizziness', ...flags.map(flagReason)], 'and');
  }
  const reasons = flags.map(flagReason);
  return joinList(reasons, 'and');
}

export function buildBrief(data: IntakeData, appointmentId: string): BriefInput {
  const d = derive(data);
  const reason = urgentReason(d);
  const brief: BriefInput = {
    appointment_id: appointmentId,
    language_spoken: data.prior?.language_spoken ?? languageSpoken(data),
    summary_patient: patientSummary(data, d),
    summary_en: englishSummary(data, d),
    terms: termsOf(data, d),
    coverage: coverageOf(data, d),
    urgent_flag: Boolean(reason) || Boolean(data.prior?.urgent_flag),
  };
  const r = reason ?? data.prior?.urgent_reason;
  if (r) brief.urgent_reason = r;
  return brief;
}

// ---------- edits at read-back ----------

const REMOVE_MARKERS = [
  'mat bhejo', 'mat bhejiye', 'mat batao', 'mat bataiye', 'mat likho', 'hata do', 'hata dijiye', 'hatao', 'nikal do', 'nikal dijiye', 'nahi bhejna',
  'mat daalo', 'remove', 'delete', 'मत भेजो', 'मत भेजिए', 'मत बताओ', 'मत बताइए', 'हटा दो', 'हटा दीजिए', 'हटाओ', 'निकाल दो', 'निकाल दीजिए', 'नहीं भेजना',
  'அனுப்ப வேண்டாம்', 'நீக்கு', 'পাঠাবেন না', 'বাদ দিন', 'पाठवू नका', 'काढून टाका',
];
const FILLERS = ['wali baat', 'wala baat', 'wali', 'wala', 'vali', 'baat', 'ke baare mein', 'ke bare mein', 'ki baat', 'ka', 'ki', 'ke', 'yeh', 'ye', 'woh', 'vo', 'doctor ko', 'please', 'bas',
  'वाली बात', 'वाली', 'वाला', 'बात', 'के बारे में', 'की', 'का', 'के', 'यह', 'वो', 'डॉक्टर को'];

export function isRemoval(text: string): boolean {
  return hasAny(normalise(text), REMOVE_MARKERS);
}

function removalTarget(text: string): string[] {
  let t = ` ${normalise(text)} `;
  for (const m of [...REMOVE_MARKERS, ...FILLERS].map(normalise).sort((a, b) => b.length - a.length)) {
    t = t.split(` ${m} `).join(' ');
  }
  return t.split(' ').filter((w) => w.length >= 2);
}

export interface EditResult {
  data: IntakeData;
  changed: boolean;
}

/** "Kya badalna hai?" She removes something or corrects something. Nothing is asked again. */
export function applyEdit(data: IntakeData, text: string): EditResult {
  const before = JSON.stringify(buildBrief(data, 'x'));
  let next: IntakeData;
  if (isRemoval(text)) {
    const words = removalTarget(text);
    const target = words.join(' ');
    const d = derive(data);
    const removedTerms = new Set(data.removedTerms);
    const removedItems = new Set(data.removedItems);
    if (target) {
      for (const t of d.terms) {
        if (t.variants.some((v) => hasAny(target, [v])) || words.includes(normalise(t.phrase))) {
          removedTerms.add(t.id);
          for (const id of t.fills ?? []) removedItems.add(id);
        }
      }
      for (const item of BANK) {
        if (item.topic_words.some((w) => hasAny(target, [w]))) {
          if (d.slots[item.id] || item.privacy === 'B') removedItems.add(item.id);
        }
      }
      for (const [id, slot] of Object.entries(d.slots)) {
        if (slot.sayLang === 'any' && slot.say && words.some((w) => hasAny(normalise(slot.say ?? ''), [w]))) removedItems.add(id);
      }
    }
    // Keep core "what" unless every complaint term is gone.
    const keptChief = d.terms.filter((t) => t.chief && !removedTerms.has(t.id));
    if (keptChief.length) removedItems.delete('C1');
    next = { ...data, removedTerms: [...removedTerms], removedItems: [...removedItems] };
  } else {
    next = { ...data, utterances: [...data.utterances, text] };
  }
  const after = JSON.stringify(buildBrief(next, 'x'));
  return { data: next, changed: before !== after };
}
