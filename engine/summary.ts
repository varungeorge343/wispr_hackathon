// Dev A: builds the brief (both summaries, terms, coverage) from what she said, and applies her edits.
// Everything is re-derived from the utterances on each call, so edits and corrections stay consistent.
import type { AiResult, AiSymptom, BriefInput, CoverageItem, Term } from '../shared/types';
import {
  BANK,
  BANK_BY_ID,
  GLOSSARY_BY_ID,
  type Duration,
  type Extraction,
  type GlossaryEntry,
  type Lang,
  type Severity,
  type Slot,
  extract,
  NOT_UNDERSTOOD,
  flagReason,
  splitClauses,
  patientClauses,
  readSeverity,
  hasAny,
  normalise,
  replaceDuration,
} from './extract';
import { supportedSymptoms } from './ai';
import script from './script.json';

/** What the patient view holds in page memory during one intake. Never stored. */
export interface IntakeData {
  lang: Lang;
  utterances: string[];
  removedItems: string[];
  removedTerms: string[];
  /** Which follow-up topics each answer was given to (index into utterances). */
  answers?: { index: number; itemIds: string[] }[];
  /** What the model understood, when a key is set. null: asked and failed. undefined: not asked yet. */
  ai?: AiResult | null;
  /**
   * The summary she hears, when she speaks a language the app has no summary sentences for: the English
   * one, translated for her. Cleared whenever the summary changes. Never stored on the server's side of the doctor's view.
   */
  patientText?: string;
  /** The language she speaks, when it is not one of the four the app writes summaries in ("Telugu"). */
  spokenName?: string;
  /**
   * Her utterances in English, by the same index, so the rules (which know English) can read what she said in
   * any language. undefined: not asked for yet. '': on its way. null: could not be translated.
   */
  english?: (string | null | undefined)[];
  /**
   * What the model read from her words before the follow-up: which complaints she described, which topics she
   * answered, which red flags she clearly said. Ids from fixed lists only. null: asked and failed.
   */
  understood?: { modules: string[]; covered: string[]; flags: string[] } | null;
}

/** The model's result is used only while she has removed nothing: it was written from everything she said. */
function usableAi(data: IntakeData): AiResult | undefined {
  if (!data.ai || data.removedItems.length || data.removedTerms.length) return undefined;
  return { ...data.ai, symptoms: supportedSymptoms(data.ai, data.utterances) };
}

export const UNREAD_EN = 'Her description was not understood by the phrase list: ask her what brings her in.';

export function emptyIntake(lang: Lang): IntakeData {
  return { lang, utterances: [], removedItems: [], removedTerms: [] };
}

/** One complaint in the single record: what the phrase list and the model each know about it. */
export interface Symptom {
  since?: Duration;
  severity?: Severity;
  name: string; // English
  entry?: GlossaryEntry; // from the phrase list
  model?: AiSymptom; // its place, time and how bad, or the whole complaint when the list lacks it
}

export interface Derived {
  /** The complaints, each once. Both summaries are written from this list. */
  symptoms: Symptom[];
  slots: Record<string, Slot>;
  terms: GlossaryEntry[];
  negatedTerms: GlossaryEntry[];
  modules: Set<string>;
  flags: string[];
  duration?: Duration;
  severity?: Severity;
  /** Terms found only in the English of what she said: the English words that matched, by term id. */
  viaEnglish: Map<string, string>;
  /** `duration` was read only through a translation, or is the model's own reading: it is shown as "(AI)". */
  durationAi: boolean;
  /** `severity` was read only through a translation: it is shown as "(AI)". */
  severityAi: boolean;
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
/** Modules where "where is it?" is a question. */
const HAS_PLACE = ['pain', 'lump'];

/** The doctor is told a place that the phrase list's name does not already say. */
function addsPlace(x: Symptom): boolean {
  return Boolean(x.model?.location && x.entry && HAS_PLACE.includes(x.entry.module ?? '') && !x.entry.fills?.includes('C4'));
}

/**
 * Merges the two readings into one list. The phrase list names what it knows; the model adds each
 * complaint's detail and the complaints the list lacks. A complaint the model left out stays.
 */
function recordOf(ai: AiResult | undefined, terms: GlossaryEntry[], details: Extraction['details'], utterances: string[]): Symptom[] {
  const chief = terms.filter((t) => t.chief);
  const matches = (model: AiSymptom) => {
    const read = new Set(extract(model.quote, ['discharge']).terms.map((h) => h.id));
    const exact = terms.filter((t) => t.clinical_term.toLowerCase() === model.clinical_term.toLowerCase() || read.has(t.id));
    if (exact.length || model.clinical_term.toLowerCase() !== 'itching') return exact;
    // The helper sometimes quotes just "khujli" from "niche khujli".
    const quote = ` ${normalise(model.quote)} `;
    const localized = utterances.flatMap(patientClauses).some(c => ` ${c.norm} `.includes(quote)
      && extract(c.orig).terms.some(h => h.id === 'genital_itch' && !h.negated));
    return localized ? terms.filter(t => t.id === 'genital_itch') : [];
  };
  // A complaint the model reports belongs with the main ones, even if the list treats it as minor.
  const reported = new Set((ai?.symptoms ?? []).flatMap((m) => matches(m)));
  const main = (chief.length ? terms.filter((t) => t.chief || reported.has(t) || details[t.id]?.since || details[t.id]?.severity) : terms).map((entry): Symptom => ({ name: entry.clinical_term, entry }));
  const added: Symptom[] = [];
  for (const model of ai?.symptoms ?? []) {
    const same = matches(model);
    if (!same.length) {
      added.push({ name: model.clinical_term, model });
      continue;
    }
    const mine = main.find((x) => !x.model && x.entry && same.includes(x.entry));
    if (!mine) continue;
    mine.model = model;
    // A bare "pain" is little use to the doctor: say where, or use the model's more exact name.
    if (mine.entry?.clinical_term === 'pain') {
      const exact = model.clinical_term.toLowerCase();
      if (model.location) mine.name = `pain in the ${model.location.toLowerCase()}`;
      else if (exact !== 'pain' && /pain|ache/.test(exact)) mine.name = exact;
    }
  }
  // A bare "dard" said again later is the pain already listed, not a second one.
  const detailed = main.some((x) => x.model && x.entry?.module === 'pain' && x.entry.id !== 'pain');
  return [...main.filter((x) => !(detailed && x.entry?.id === 'pain' && !x.model)), ...added];
}

const sameDuration = (a: Duration | undefined, b: Duration) => a?.n === b.n && a?.unit === b.unit;

/** Whether length of time and how bad differ between complaints, so each must be said on its own. */
function perSymptom(symptoms: Symptom[]) {
  const times = new Set(symptoms.map(x => x.since && durationEn(x.since)));
  // One with words of its own that the rules cannot read must not be given another's length of time.
  const unread = symptoms.some((x) => x.model?.since_said && !x.model.since);
  return { time: times.size > 1 || (unread && times.size > 0), bad: symptoms.length > 1 && symptoms.some((x) => x.severity) };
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

  const viaEnglish = new Map<string, string>();
  let durationAi = false;
  let severityAi = false;
  // The model's reading before the follow-up, when it came: what it names decides which English-only finds count.
  const model = data.understood || undefined;
  const read = (ex: Extraction) => Object.values(ex.slots).some((x) => x.status === 'covered') || ex.terms.length > 0 || Boolean(ex.duration || ex.severity);
  const details: Extraction['details'] = {};
  const extractions = data.utterances.map(() => ({ understood: false, declined: false }));
  data.utterances.forEach((utterance, index) => {
    // The rules read her own words first, then the English of them, so a language they know no words in is read too.
    const english = data.english?.[index] || undefined;
    const readings: { ex: Extraction; fromEnglish: boolean }[] = [{ ex: extract(utterance, [...modules]), fromEnglish: false }];
    if (english && patientClauses(utterance).length === splitClauses(utterance).length) readings.push({ ex: extract(english, [...modules]), fromEnglish: true });
    const own = readings[0].ex;
    const hasLocalizedItchOnly = own.terms.some(t => t.id === 'genital_itch')
      && !own.terms.some(t => GLOSSARY_BY_ID.get(t.id)?.clinical_term === 'itching');
    extractions[index] = { understood: readings.some((r) => read(r.ex)), declined: readings.some((r) => Boolean(r.ex.declined)) };
    for (const { ex, fromEnglish } of readings) {
      for (const [id, detail] of Object.entries(ex.details)) {
        if (fromEnglish && id === 'itch' && hasLocalizedItchOnly) continue;
        details[id] = fromEnglish ? { ...detail, ...details[id] } : { ...details[id], ...detail };
      }
      for (const [id, slot] of Object.entries(ex.slots)) {
        if (fromEnglish && slots[id]) continue; // her own words come first
        // Never downgrade something she answered to "did not share".
        if (slot.status === 'did_not_share' && slots[id]?.status === 'covered') continue;
        // Read only through a translation: the doctor sees "(AI)" and confirms. ("Mentioned, not understood" is not an answer.)
        const tag = fromEnglish && slot.status === 'covered' && !Object.values(NOT_UNDERSTOOD).includes(slot.answer_en);
        slots[id] = tag ? { ...slot, answer_en: `${slot.answer_en} (AI)` } : slot;
      }
      for (const hit of ex.terms) {
        const entry = GLOSSARY_BY_ID.get(hit.id);
        if (!entry || data.removedTerms.includes(entry.id)) continue;
        // A less specific translation of the same utterance is not another complaint.
        if (fromEnglish && hit.id === 'itch' && hasLocalizedItchOnly) continue;
        // Found only in the English: it was read through a translation, so the doctor always confirms it.
        if (fromEnglish && (positive.has(entry.id) || (negated.has(entry.id)))) continue;
        // A translation can lose a symptom or invent one (a live check turned "bleeding" into "vomiting"). Once the model
        // has read her story, a term found only through the English counts only if it fits a complaint the model named.
        if (fromEnglish && model && !(entry.module && model.modules.includes(entry.module))) continue;
        // A mishearing is never certain, and an exact hit for the same term takes precedence.
        const found: GlossaryEntry = hit.fuzzy || fromEnglish ? { ...entry, confidence: 'Low' } : entry;
        if (fromEnglish && !hit.negated) viaEnglish.set(entry.id, entry.variants.find((v) => hasAny(normalise(english ?? ''), [v])) ?? entry.clinical_term);
        if (hit.negated) {
          if (!positive.has(entry.id)) negated.set(entry.id, found);
        } else {
          const earlier = positive.get(entry.id);
          positive.set(entry.id, hit.fuzzy && earlier ? earlier : found);
          negated.delete(entry.id);
        }
      }
      for (const m of ex.modules) modules.add(m);
      if (!fromEnglish) for (const f of ex.flags) flags.add(f);
      if (ex.duration && (!fromEnglish || !own.duration)) {
        duration = ex.duration;
        durationAi = fromEnglish;
      }
      if (ex.severity && (!fromEnglish || !own.severity)) {
        severity = ex.severity;
        severityAi = fromEnglish;
      }
    }
  });


  const terms = [...positive.values()];
  // Complaint modules come only from the terms she kept.
  const keptModules = new Set<string>();
  for (const t of terms) if (t.module) keptModules.add(t.module);
  // The model names the complaint in any language, so the topics for it apply even when the phrase list has no word for it.
  for (const m of data.understood?.modules ?? []) keptModules.add(m);

  // Slots filled by glossary terms.
  const fillers = new Map<string, GlossaryEntry[]>();
  for (const t of terms) for (const id of t.fills ?? []) fillers.set(id, [...(fillers.get(id) ?? []), t]);
  const hasChief = terms.some((t) => t.chief);
  const ai = usableAi(data);
  const symptoms = recordOf(ai, terms, details, data.utterances);
  for (const x of symptoms) {
    const own = x.entry && details[x.entry.id];
    x.since = x.model?.since ?? own?.since;
    x.severity = x.model?.severity ?? own?.severity;
  }
  // A later standalone correction can replace the only reported duration.
  const timed = symptoms.filter(x => x.since);
  if (duration && timed.length === 1 && !sameDuration(timed[0].since, duration)) {
    const last = data.utterances.at(-1) ?? '';
    if (!extract(last).terms.length && extract(last).duration) timed[0].since = duration;
  }
  const inList = new Set(symptoms.map((x) => x.entry));
  for (const [id, entries] of fillers) {
    if (slots[id]?.status === 'covered' && !['D4', 'C9', 'U1', 'U2', 'F2'].includes(id)) continue;
    // With no chief complaint the first sentence already names these: no "Also" for them.
    const nonChief = hasChief ? entries.filter((e) => !e.chief && !inList.has(e)) : [];
    const says = nonChief.map((e) => sayOf(e, data.lang));
    const custom = HEALTH_FILLS_SAY[id];
    slots[id] = {
      status: 'covered',
      answer_en: upperFirst(entries.map((e) => e.clinical_term).join(', ')),
      sentence_en: nonChief.length ? `Also: ${joinList(nonChief.map((e) => e.clinical_term), 'and')}.` : undefined,
      say: nonChief.length && data.lang !== 'hi' ? joinList(says, script.and[data.lang]) : nonChief.length ? (custom ? custom(says) : `साथ में ${says.join(' और ')} भी है`) : undefined,
      sayLang: data.lang === 'hi' ? 'hi' : 'reply',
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
  if (data.utterances.some(Boolean) && !terms.length) {
    // Her words are kept for the read-back to her; the doctor reads English only.
    slots.C1 ??= { status: 'covered', answer_en: NOT_UNDERSTOOD.problem, say: data.utterances[0], sayLang: 'any' };
  }
  if (symptoms.length) {
    const marked = symptoms.some((x) => !x.entry) ? ' (AI)' : '';
    slots.C1 = { ...slots.C1, status: 'covered', answer_en: `${upperFirst(symptoms.map((x) => x.name).join(', '))}${marked}` };
  }
  // A length of time only the model read (the rules and the English could not): shown, tagged "(AI)". When the
  // complaints have different lengths, the per-complaint line below says each.
  if (!duration) {
    const lengths = new Map(symptoms.flatMap((x) => (x.model?.since && x.model.since_ai ? [[durationEn(x.model.since), x.model.since] as const] : [])));
    if (lengths.size === 1) {
      duration = [...lengths.values()][0];
      durationAi = true;
    }
  }
  if (duration) slots.C2 = { status: 'covered', answer_en: `${durationEn(duration)}${durationAi ? ' (AI)' : ''}` };
  if (perSymptom(symptoms).time) {
    const each = symptoms.flatMap((x) => (x.since ? [`${x.name}: ${durationEn(x.since)}`] : []));
    slots.C2 = { status: 'covered', answer_en: `${upperFirst(each.join('; '))}${symptoms.some(x => x.model?.since) || durationAi ? ' (AI)' : ''}` };
  }
  if (perSymptom(symptoms).bad) slots.C3 = { status: 'covered', answer_en: symptoms.filter(x => x.severity).map(x => x.name + ': ' + x.severity).join('; ') };
  else if (severity) slots.C3 = { status: 'covered', answer_en: `${severity}${severityAi ? ' (AI)' : ''}` };
  // "Where" comes from the pain or lump itself, never from words about another complaint.
  const hasPlace = (x: Symptom) => (x.entry ? HAS_PLACE.includes(x.entry.module ?? '') : /pain|ache|lump|swelling/i.test(x.name));
  const place = symptoms.find((x) => x.model?.location && hasPlace(x))?.model?.location;
  if (place) slots.C4 = { ...slots.C4, status: 'covered', answer_en: `${upperFirst(place)} (AI)` };

  // A follow-up answer that filled none of the topics asked is noted under those topics. When she
  // said she did not know, the topics still empty say so, even if another was answered later.
  for (const { index, itemIds } of data.answers ?? []) {
    const ex = extractions[index];
    if (!ex) continue;
    const empty = itemIds.filter((id) => !slots[id]);
    if (ex.declined) {
      for (const id of empty) slots[id] = { status: 'did_not_share', answer_en: '' };
    } else if (!ex.understood) {
      // Where she answered something else instead, these stay "Not asked".
      const words = normalise(data.utterances[index]);
      for (const id of empty) {
        const topics = BANK_BY_ID.get(id)?.topic_words ?? [];
        if (hasAny(words, topics) || (id === 'C5' && hasAny(words, ['pehle se', 'पहले से']))) {
          slots[id] = { status: 'covered', answer_en: NOT_UNDERSTOOD.answered };
        }
      }
    }
  }

  // Topics the model says she already answered, that the rules could not read: they are not asked again. The doctor
  // sees "Answered, not understood" until the read-back fills them in from what she said.
  for (const id of data.understood?.covered ?? []) {
    if (id === 'C1' || slots[id] || !BANK_BY_ID.has(id) || data.removedItems.includes(id)) continue;
    slots[id] = { status: 'covered', answer_en: NOT_UNDERSTOOD.answered };
  }

  // The model fills only what the rules did not understand.
  if (ai) {
    const unclear: string[] = Object.values(NOT_UNDERSTOOD);
    for (const [id, answer] of Object.entries(ai.slots)) {
      if (!BANK_BY_ID.has(id)) continue;
      const rules = slots[id];
      if (rules && !unclear.includes(rules.answer_en)) {
        // The rules' answer stands. Their sentence is Hindi: another language gets the model's.
        if (answer.say && data.lang !== 'hi' && rules.status === 'covered') slots[id] = { ...rules, say: answer.say, sayLang: 'reply' };
        continue;
      }
      // Marked, so the doctor knows which answers came from the model rather than the phrase list.
      const marked = `${answer.answer} (AI)`;
      const label = BANK_BY_ID.get(id)?.label_en ?? id;
      // Read back in her language, so she approves what the doctor is told; else in her own words.
      slots[id] = { status: 'covered', answer_en: marked, sentence_en: `${label}: ${marked}.`, say: answer.say ?? answer.quote, sayLang: answer.say ? 'reply' : 'any' };
    }
  }

  if (data.removedItems.includes('C2')) {
    duration = undefined;
    for (const x of symptoms) x.since = undefined;
  }
  if (data.removedItems.includes('C3')) {
    severity = undefined;
    for (const x of symptoms) x.severity = undefined;
  }
  for (const id of data.removedItems) delete slots[id];
  return { symptoms, slots, terms, negatedTerms: [...negated.values()], modules: keptModules, flags: [...flags], duration, severity, viaEnglish, durationAi, severityAi };
}

// ---------- coverage ----------

/** Question-bank items that apply to what she described, in history-taking order. */
export function applicableIds(d: Derived): string[] {
  return BANK.filter((item) => {
    if (d.slots[item.id]) return true;
    if (item.id === 'F1') return d.symptoms.some(x => /fever/i.test(x.name)) || d.terms.some(t => ['fever', 'high_fever'].includes(t.id));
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
  return [...ids]
    .map((id) => BANK_BY_ID.get(id))
    .filter((item) => item !== undefined)
    .sort((a, b) => a.order - b.order)
    .map((item): CoverageItem => {
      if (data.removedItems.includes(item.id)) return { item_id: item.id, label_en: item.label_en, status: 'removed', answer: '' };
      const slot = d.slots[item.id];
      if (!slot) return { item_id: item.id, label_en: item.label_en, status: 'not_asked', answer: '' };
      return { item_id: item.id, label_en: item.label_en, status: slot.status, answer: slot.status === 'covered' ? slot.answer_en : '' };
    });
}

// ---------- summaries ----------

type ScriptSummary = { lead: string; lead_no_symptoms: string; since: string; severity: Record<Severity, string>; severity_of: Record<Severity, string>; quoted: string };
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
  if (d.n === 'yesterday') return { hi: 'कल से ', ta: 'நேற்றிலிருந்து ', bn: 'গতকাল থেকে ', mr: 'कालपासून ' }[lang];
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
  return words && d.duration ? replaceDuration(text, words, d.duration) : text;
}

/** Items the lead sentence already says, or that never get their own sentence. */
const IN_LEAD = new Set(['C1', 'C2', 'C3']);

function orderedSlots(data: IntakeData, d: Derived): [string, Slot][] {
  return coverageOf(data, d)
    .filter((c) => c.status === 'covered' && !IN_LEAD.has(c.item_id) && d.slots[c.item_id])
    .map((c) => [c.item_id, d.slots[c.item_id]]);
}

/**
 * A model's Hindi name, made to fit before "की तकलीफ़". It is sometimes a whole clause:
 * "नींद न आना" and "नींद नहीं आ रही" become "नींद न आने", "सो नहीं पा रही हूँ" becomes "सो न पाने".
 */
const beforeKi = (said: string) =>
  said
    .replace(/^(आप|मैं)\s+/, '')
    .replace(/\s+(हूँ|हूं|है|हैं)$/, '')
    .replace(/नहीं (\S+) (रही|रहा|रहे)$/, 'न $1ने')
    .replace(/(\S+) (रही|रहा|रहे)$/, '$1ने')
    .replace(/ना$/, 'ने');

export function patientSummary(data: IntakeData, d: Derived = derive(data)): string {
  const lang = data.lang;
  // "Safed paani" names the complaint whatever the colour, but reading it back beside "it is yellow" sounds wrong.
  const colour = d.slots.D1?.status === 'covered' ? d.slots.D1.answer_en : undefined;
  const otherColour = colour !== undefined && !colour.startsWith('White') && !(Object.values(NOT_UNDERSTOOD) as string[]).includes(colour);
  const sayIn = (t: GlossaryEntry) => (otherColour && t.say_other_colour?.[lang]) || sayOf(t, lang);
  const tpl = SUMMARY[lang];
  const and = (script as { and: Record<string, string> }).and[lang];
  const per = perSymptom(d.symptoms);
  const timeOf = (x: Symptom) => (per.time && x.since ? durationSay(x.since, lang) : '');
  /** Without a name from the model: her words already name the place, so they replace the list's wording. */
  const inHerWords = (x: Symptom) =>
    addsPlace(x) && !x.model?.say && x.model?.location_said !== undefined && normalise(x.model.quote).includes(normalise(x.model.location_said));
  /** The phrase list's wording where it has her language; otherwise the model's, never another language's. */
  const wording = (x: Symptom & { entry: GlossaryEntry }) => {
    // The Hindi wording is checked; elsewhere, or for a bare "pain", the model's is more exact.
    const preferModel = lang !== 'hi' || !x.entry.say[lang] || x.entry.clinical_term === 'pain' || addsPlace(x);
    return (preferModel ? x.model?.say : undefined) ?? sayIn(x.entry);
  };
  const known = d.symptoms.flatMap((x) => (x.entry ? [{ ...x, said: inHerWords(x) && x.model ? x.model.quote : wording({ ...x, entry: x.entry }) }] : []));
  // Complaints the list lacks are named with the model's everyday word, so she hears in her language
  // what the doctor is told. Without one, her own words are read back, with hers for how long.
  const named = d.symptoms.flatMap((x) => (!x.entry && x.model?.say ? [{ ...x, said: x.model.say }] : []));
  /** The whole clause her words come from: a shorter piece may drop a "not". */
  const wholeClause = (quote: string) => data.utterances.flatMap(splitClauses).find((c) => ` ${c.norm} `.includes(` ${normalise(quote)} `))?.orig ?? quote;
  const unnamed = d.symptoms.flatMap((x) => (!x.entry && x.model && !x.model.say ? [{ ...x, said: wholeClause(x.model.quote) }] : []));
  const listed = [...known, ...named];
  const withTime = (x: Symptom & { said: string }) => {
    if (!per.time) return quoteOf(x.said, d, lang);
    const since = x.model?.since_said;
    return since && !normalise(x.said).includes(normalise(since)) ? `${since} ${x.said}` : x.said;
  };
  const addedQuote = unnamed.length ? tpl.quoted.replace('{text}', unnamed.map(withTime).join(', ')) : '';
  const parts: string[] = [];
  const dur = d.duration && !per.time ? durationSay(d.duration, lang) : '';
  if (listed.length) {
    const inLead = (x: (typeof listed)[number]) => (lang === 'hi' && !x.entry ? beforeKi(x.said) : x.said);
    parts.push(tpl.lead.replace('{duration}', dur).replace('{symptoms}', joinList(listed.map((x) => `${timeOf(x)}${inLead(x)}`), and)));
  } else if (unnamed.length) {
    if (dur) parts.push(tpl.lead_no_symptoms.replace('{duration}', dur));
    parts.push(addedQuote);
  } else if (d.slots.C1?.sayLang === 'any' && d.slots.C1.say) {
    parts.push(tpl.quoted.replace('{text}', quoteOf(d.slots.C1.say, d, lang)));
  } else if (dur) {
    parts.push(tpl.lead_no_symptoms.replace('{duration}', dur));
  }
  if (per.bad) {
    for (const x of [...listed, ...unnamed]) {
      // Not said twice when the words just read back already say it.
      if (x.severity && readSeverity(x.said) !== x.severity) parts.push(tpl.severity_of[x.severity].replace('{symptom}', x.said));
    }
  } else if (d.severity && parts.length) {
    // Not said twice when the words just read back already say it.
    const heard = known.length === 1 && inHerWords(known[0]) && readSeverity(known[0].said) === d.severity;
    if (!heard) parts[0] += `, ${tpl.severity[d.severity]}`;
  }
  if (listed.length && addedQuote) parts.push(addedQuote);
  // "Safed paani" has already told her the colour is white.
  const saidWhite = parts.some((p) => hasAny(normalise(p), ['safed', 'white', 'सफ़ेद']));
  const seen = new Set<string>();
  /** Her own words, unless an earlier part already says them. */
  const quote = (said: string) => {
    if (!parts.some((p) => ` ${normalise(p)} `.includes(` ${normalise(said)} `))) parts.push(tpl.quoted.replace('{text}', said));
  };
  // A place she gave elsewhere is read back too: she approves what the doctor is told.
  for (const x of known) if (addsPlace(x) && !x.model?.say && !inHerWords(x) && x.model?.location_said) quote(x.model.location_said);
  for (const [id, slot] of orderedSlots(data, d)) {
    if (id === 'D1' && slot.answer_en === 'White' && saidWhite) continue;
    if (!slot.say || seen.has(slot.say)) continue;
    seen.add(slot.say);
    if (slot.sayLang === 'any') quote(slot.say);
    else if (slot.sayLang === 'reply' || lang === 'hi') parts.push(slot.say);
  }
  if (!d.duration && d.slots.C2?.sentence_en && d.slots.C2.say) quote(d.slots.C2.say);
  const fresh = parts.map((p) => p.trim().replace(/[।.]$/, '')).filter(Boolean);
  const stop = lang === 'hi' || lang === 'mr' ? '।' : lang === 'bn' ? '।' : '.';
  const text = fresh.length ? fresh.join(`${stop} `) + stop : '';
  return text;
}

/** The length of time for the doctor, with "(AI)" when only the model read it. */
const lengthOf = (d: Derived) => (d.duration ? `${durationEn(d.duration)}${d.durationAi ? ' (AI)' : ''}` : '');

export function englishSummary(data: IntakeData, d: Derived = derive(data)): string {
  const sentences: string[] = [];
  const per = perSymptom(d.symptoms);
  const each = d.symptoms.map((x) => {
    // A name like "abdominal pain" already says where.
    const showPlace = !x.entry || (addsPlace(x) && x.entry.clinical_term !== 'pain');
    const notes = [
      showPlace ? x.model?.location : undefined,
      per.bad && x.severity ? lowerFirst(x.severity) : undefined,
      per.time && x.since ? durationEn(x.since) : undefined,
    ].filter(Boolean);
    return `${x.name}${notes.length ? ` (${notes.join(', ')})` : ''}${x.entry ? '' : ' (AI)'}`;
  });
  if (each.length) {
    const severity = d.severity && !per.bad ? `, ${lowerFirst(d.severity)}${d.severityAi ? ' (AI)' : ''}` : '';
    const lead = `${joinList(each, 'and')}${severity}`;
    const since = d.duration?.n === 'yesterday' ? upperFirst(lengthOf(d)) : 'For ' + lengthOf(d);
    sentences.push(d.duration && !per.time ? `${since}: ${lead}.` : `${upperFirst(lead)}.`);
  } else if (d.slots.C1?.sayLang === 'any') {
    sentences.push(UNREAD_EN);
    if (d.duration) sentences.push(`For ${lengthOf(d)}.`);
  } else if (d.duration) {
    sentences.push(`For ${lengthOf(d)}.`);
  }
  const since = d.slots.C2;
  if (!d.duration && since?.sentence_en) sentences.push(since.sentence_en);
  for (const [, slot] of orderedSlots(data, d)) {
    if (slot.sentence_en && !sentences.includes(slot.sentence_en)) sentences.push(slot.sentence_en);
  }
  const text = sentences.join(' ');
  return text;
}

export function termsOf(data: IntakeData, d: Derived = derive(data)): Term[] {
  const out: Term[] = d.terms.map((t): Term => {
    // Read through a translation: her words were English to the rules, so the doctor sees those and confirms.
    const english = d.viaEnglish.get(t.id);
    return english !== undefined
      ? { her_phrase: english, clinical_term: t.clinical_term, confidence: 'Low', source: 'model' }
      : { her_phrase: t.phrase, clinical_term: t.clinical_term, confidence: t.confidence, source: 'dictionary' };
  });
  for (const { entry, model } of d.symptoms) {
    // The model reads between the lines, so the doctor always confirms its terms.
    if (!entry && model) out.push({ her_phrase: model.her_phrase, clinical_term: model.clinical_term, confidence: 'Low', source: 'model' });
  }
  return out;
}

const LANGUAGE_NAMES: Record<Lang, string> = { hi: 'Hindi', ta: 'Tamil', bn: 'Bengali', mr: 'Marathi' };
const ENGLISH_HINTS = ['problem', 'discharge', 'pain', 'period', 'doctor', 'medicine', 'white', 'burning', 'itching', 'yes', 'no', 'cream', 'allergy', 'pregnant'];

export function languageSpoken(data: IntakeData): string {
  const all = normalise(data.utterances.join(' '));
  const mixed = hasAny(all, ENGLISH_HINTS);
  return `${data.spokenName ?? LANGUAGE_NAMES[data.lang]}${mixed ? ' (mixed with English)' : ''}`;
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
    language_spoken: languageSpoken(data),
    summary_patient: data.patientText ?? patientSummary(data, d),
    summary_en: englishSummary(data, d),
    terms: termsOf(data, d),
    coverage: coverageOf(data, d),
    urgent_flag: Boolean(reason),
  };
  if (reason) brief.urgent_reason = reason;
  return brief;
}

/**
 * A later addition merged into the brief already sent (scenario H). Earlier answers stand unless she
 * removed them; new complaints and terms are added.
 */
export function mergeAddition(prior: BriefInput, added: BriefInput): BriefInput {
  const addedText = added.summary_en;
  const before = new Map(prior.coverage.map((c) => [c.item_id, c]));
  const after = new Map(added.coverage.map((c) => [c.item_id, c]));
  const order = (id: string) => BANK_BY_ID.get(id)?.order ?? 999;
  const coverage = [...new Set([...before.keys(), ...after.keys()])]
    .sort((a, b) => order(a) - order(b))
    .map((id) => {
      const old = before.get(id);
      const now = after.get(id);
      if (id === 'C1' && old?.status === 'covered' && now?.answer === NOT_UNDERSTOOD.problem && old.answer !== now.answer) {
        return { ...old, answer: old.answer + '. Added later: ' + NOT_UNDERSTOOD.problem };
      }
      const unsaid = old && (old.status === 'not_asked' || (now?.status === 'covered' && (old.status === 'did_not_share' || Object.values(NOT_UNDERSTOOD).includes(old.answer))));
      return now && (!old || unsaid || now.status === 'removed') ? now : old!;
    });
  const reason = [...new Set([prior.urgent_reason, added.urgent_reason].filter(Boolean))].join(' and ');
  return {
    ...prior,
    summary_patient: [prior.summary_patient, added.summary_patient].filter(Boolean).join(' '),
    summary_en: [prior.summary_en, addedText ? `Added later: ${addedText}` : ''].filter(Boolean).join(' '),
    terms: [...prior.terms.filter((p) => !added.terms.some((t) => t.her_phrase === p.her_phrase)), ...added.terms],
    coverage,
    urgent_flag: prior.urgent_flag || added.urgent_flag,
    ...(reason ? { urgent_reason: reason } : {}),
  };
}

// ---------- edits at read-back ----------

const REMOVE_MARKERS = [
  'mat bhejo', 'mat bhejiye', 'mat batao', 'mat bataiye', 'mat likho', 'hata do', 'hata dijiye', 'hatao', 'nikal do', 'nikal dijiye', 'nahi bhejna',
  'mat daalo', 'remove', 'delete', 'मत भेजो', 'मत भेजिए', 'मत बताओ', 'मत बताइए', 'हटा दो', 'हटा दीजिए', 'हटाओ', 'निकाल दो', 'निकाल दीजिए', 'नहीं भेजना',
  'அனுப்ப வேண்டாம்', 'நீக்கு', 'পাঠাবেন না', 'বাদ দিন', 'पाठवू नका', 'काढून टाका',
];
const FILLERS = ['wali baat', 'wala baat', 'wali', 'wala', 'vali', 'baat', 'ke baare mein', 'ke bare mein', 'ki baat', 'ka', 'ki', 'ke', 'yeh', 'ye', 'woh', 'vo', 'doctor ko', 'please', 'bas', 'the part about', 'the', 'part', 'பற்றிய விஷயம்', 'பற்றிய', 'விஷயம்', 'কথাটা', 'বিষয়টা', 'बद्दलची गोष्ट',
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
  // Changes are judged on what the rules read, so the model's text cannot hide or fake one.
  const read = (d: IntakeData) => JSON.stringify(buildBrief({ ...d, ai: undefined }, 'x'));
  const before = read(data);
  let next: IntakeData;
  if (isRemoval(text)) {
    const words = removalTarget(text);
    const target = words.join(' ');
    const d = derive(data);
    const removedTerms = new Set(data.removedTerms);
    const removedItems = new Set(data.removedItems);
    if (target) {
      const matches = d.terms.filter(t => [t.clinical_term, ...t.variants].some(v =>
        hasAny(target, [v]) || normalise(v).split(' ').includes(target)));
      if (matches.length > 1) return { data, changed: false };
      for (const t of matches) {
          removedTerms.add(t.id);
          for (const id of t.fills ?? []) if (!d.terms.some(other => other !== t && other.fills?.includes(id))) removedItems.add(id);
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
    if (removedTerms.size === data.removedTerms.length && removedItems.size === data.removedItems.length) return { data, changed: false };
    const keptChief = d.terms.filter((t) => t.chief && !removedTerms.has(t.id));
    if (keptChief.length) removedItems.delete('C1');
    // Rebuild from the surviving clauses so duration, flags and quotes follow the disclosure edit.
    const utterances = data.utterances.map(u => {
      if (!removedTerms.size) return u;
      return splitClauses(u).flatMap(c => {
        const hits = extract(c.orig).terms;
        if (!hits.some(t => removedTerms.has(t.id))) return [c.orig];
        // In a clause with two findings, preserve only independently identified names.
        return hits.filter(t => !removedTerms.has(t.id) && !t.negated).map(t => GLOSSARY_BY_ID.get(t.id)!.phrase);
      }).join(', ');
    });
    next = { ...data, utterances, english: undefined, understood: undefined, patientText: undefined, removedTerms: [...removedTerms], removedItems: [...removedItems] };
  } else {
    // New words: the model has to read everything again.
    next = { ...data, utterances: [...data.utterances, text], ai: undefined };
  }
  return { data: next, changed: before !== read(next) };
}
