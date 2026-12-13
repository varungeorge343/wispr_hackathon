// Dev A: the patient conversation as a pure state machine (v4 section 4).
// The UI feeds events in and carries out the effects (speak, listen, call the server).
// It speaks only pre-written lines from script.json, plus the summary built from her words.
import { BOOKING_SLOTS } from '../shared/seed';
import type { AiResult, BriefInput, IntakeStatus } from '../shared/types';
import { type Group, type Lang, BANK, aloneAnswer, describesComplaint, hasAny, hasNegation, isConsent, isNo, isYes, joinSpeechChunks, normalise, saysSomething, withoutYesLead, wordCount, yesWithCorrection } from './extract';
import { detectLanguage } from './detectLang';
import { buildFollowUp } from './invitation';
import { isCore, languageOf } from './languages';
import script from './script.json';
import { type IntakeData, applyEdit, buildBrief, coverageOf, derive, emptyIntake, isRemoval } from './summary';

/** Quiet after something she said before the app moves on (on top of the 2.5 s that ends each chunk). */
const QUIET_AFTER = 4;
/** Longer after "anything else?", so she has time to start. */
const QUIET_AFTER_PROMPT = 6;

export type Phase =
  | 'idle' // before the first tap, and after the intake ends
  | 'checking' // asked the server whether a brief already exists
  | 'greeting' // "are you alone?"
  | 'waitAlone' // she said she is not alone; waits for a tap
  | 'open' // open question; she talks for as long as she likes
  | 'invite' // one short follow-up question at a time
  | 'regather' // "anything more? I can wait"
  | 'think' // she asked for time: silent 2-minute wait
  | 'thinkCheck' // "kuch aur yaad aaya?"
  | 'readback' // summary + consent
  | 'edit' // "kya badalna hai?"
  | 'summarising' // AI on: waiting for the model before the read-back
  | 'slot' // no appointment yet: which time tomorrow?
  | 'booking'
  | 'understanding' // waiting for the model to say what a short reply meant
  | 'translating' // waiting for her language's lines, or her summary in it, to be translated
  | 'reading' // waiting for the model to read her story, before the follow-up is chosen
  | 'sending'
  | 'postMenu' // brief already sent: withdraw or add?
  | 'withdrawing';

export type ListenMode = 'normal' | 'think';

/** What the model is asked about a reply: see server/intent.ts for the allowed answers to each. */
export type IntentKind = 'greeting' | 'answer' | 'confirm' | 'menu';

/** One line to translate: its key, and the English the translation starts from. */
export interface TranslateItem {
  key: string;
  text: string;
}

/** What the machine does once a translation arrives. */
type Resume = 'greeting' | 'open' | 'not_alone' | 'readback';

export type Effect =
  // lang: the language of the text when it is not the one she speaks (English, while a translation has not arrived)
  | { type: 'say'; key: string; text: string; en: string; interruptible: boolean; lang?: string }
  | { type: 'listen'; mode: ListenMode; fresh: boolean; quietAfter?: number } // quietAfter replaces the 8/20/45 s timers
  | { type: 'stop' } // stop speaking and listening at once, waveform freezes
  | { type: 'fetchStatus' }
  | { type: 'book'; slot: string }
  | { type: 'enrich'; utterances: string[]; lang: string; known: string[] }
  // Her words in English, so the rules (which know English) can read what she said in any language
  | { type: 'toEnglish'; index: number; text: string; lang: string }
  // The model reads her story: which complaints, which topics answered, which red flags. Ids only.
  | { type: 'understand'; utterances: string[]; lang: string }
  // Translate into `lang`: `items` first (she is waiting for them), then `rest` in the background. fixed: the app's own lines.
  | { type: 'translate'; lang: string; fixed: boolean; items: TranslateItem[]; rest: TranslateItem[] }
  // Ask the model which of the allowed answers for `kind` she meant by `text`
  | { type: 'classify'; kind: IntentKind; text: string; lang: string }
  | { type: 'approve'; brief: BriefInput }
  | { type: 'add'; brief: BriefInput } // only what she added: the server merges it into what was sent
  | { type: 'withdraw' }
  | { type: 'ended'; outcome: 'sent' | 'not_sent' | 'discarded' | 'withdrawn' | 'locked' | 'closed' | 'not_alone' };

export type Event =
  | { type: 'tap' }
  | { type: 'utterance'; text: string; interrupted?: boolean; lang?: string } // interrupted: she spoke over the app; lang: as the speech service heard it (any language it can hear)
  | { type: 'silence'; seconds: number }
  | { type: 'secondVoice' }
  | { type: 'status'; status: IntakeStatus | null }
  | { type: 'booked'; ok: boolean }
  // reason, on a conflict: the doctor can already see it ('locked'), or the appointment is cancelled or past ('closed')
  | { type: 'approved'; ok: boolean; conflict?: boolean; reason?: 'locked' | 'closed' }
  | { type: 'withdrawn'; ok: boolean; conflict?: boolean }
  | { type: 'enriched'; result: AiResult | null }
  // Her utterance `index` (whose text was `source`) in English, or null when it could not be translated
  | { type: 'english'; index: number; source: string; text: string | null }
  // What the model read from her story, or null when it could not be asked
  | { type: 'understood'; result: { modules: string[]; covered: string[]; flags: string[] } | null }
  // The translation arrived (or failed: `failed` names the keys it could not do). `lines` is by key.
  | { type: 'lines'; lang: string; lines: Record<string, string>; failed?: string[] }
  // The model's answer for a reply, or null when it could not be asked
  | { type: 'classified'; intent: string | null };

export interface MachineState {
  phase: Phase;
  paused: boolean;
  /** The language the rules read her words as: the core language of her language's script. */
  lang: Lang;
  /** The language the conversation is in. The same as `lang` for the four with hand-written lines. */
  spoken: string;
  /** The app's lines translated into `extraFor`, by key, when she speaks a language with none of its own. */
  extra: Record<string, string>;
  extraFor?: string;
  /** Lines of `extraFor` the translation could not do: they are said in English. */
  missing: string[];
  /** What to do when the translation she is waiting for arrives. */
  resume?: Resume;
  /** The reply the model is being asked about. */
  pending?: { text: string; interrupted: boolean; phase: Phase; kind: IntentKind; switched: boolean };
  /** Replies to "are you alone?" that could not be understood. */
  greetingTries: number;
  /** 'en' when the summary she hears is the English one, because it could not be translated. */
  summaryLang?: string;
  appointmentId: string;
  /** True when the server has a model key; the summary is then written by the model. */
  ai: boolean;
  data: IntakeData;
  /** The last question asked, repeated by "dobara" and on resume. */
  lastQuestion: Effect[];
  regatherOffers: number;
  /** She has said something since the last question, so quiet now means "move on". */
  heard: boolean;
  /** "Anything else?" has been asked after the open answer. */
  moreAsked: boolean;
  askedGroups: Group[];
  /** Topics the current follow-up asks about, so an answer it cannot understand is noted under them. */
  askingItems: string[];
  awaitingRemoval?: boolean;
  noChangeRounds: number;
  urgentSaid: boolean;
  offeredRepeat: boolean;
  /** She has no appointment: one is booked between her consent and sending. */
  needsBooking: boolean;
  slot?: 0 | 1;
  slotTries: number;
  /** A brief was already sent: what she says now is added to it. */
  adding: boolean;
}

type Line = Record<Lang | 'en', string>;
const LINES = { ...script.lines, ...Object.fromEntries(BANK.filter(item => item.ask.en).map(item => ['ask_' + item.id, item.ask])) } as Record<string, Line>;
const DOCTOR = script.doctor as Line;

export function initialState(lang: Lang, appointmentId: string, ai = false): MachineState {
  return {
    phase: 'idle',
    paused: false,
    lang,
    spoken: lang,
    extra: {},
    missing: [],
    greetingTries: 0,
    appointmentId,
    ai,
    data: emptyIntake(lang),
    lastQuestion: [],
    regatherOffers: 0,
    heard: false,
    moreAsked: false,
    askedGroups: [],
    askingItems: [],
    noChangeRounds: 0,
    urgentSaid: false,
    offeredRepeat: false,
    needsBooking: false,
    slotTries: 0,
    adding: false,
  };
}

export interface Step {
  state: MachineState;
  effects: Effect[];
}

// Always heard in full: privacy, same-day care, consent, and the closing lines.
const MUST_FINISH = new Set(['greeting', 'not_alone', 'urgent', 'summary_outro', 'sent', 'not_sent', 'discarded', 'withdrawn', 'locked_out', 'appointment_closed', 'closed', 'kept', 'booked_0', 'booked_1', 'no_slot']);

function line(key: string, text: string, en: string, lang?: string): Effect {
  return { type: 'say', key, text, en, interruptible: !MUST_FINISH.has(key), ...(lang ? { lang } : {}) };
}

const fillDoctor = (text: string, l: Lang | 'en') => text.replace('{doctor}', DOCTOR[l]);

/** A fixed line in the language she speaks: hand-written, or translated when it has arrived, else English. */
function say(s: MachineState, key: string): Effect {
  const entry = LINES[key];
  const en = fillDoctor(entry.en, 'en');
  if (isCore(s.spoken)) return line(key, fillDoctor(entry[s.spoken], s.spoken), en);
  const translated = s.extraFor === s.spoken ? s.extra[key] : undefined;
  return translated ? line(key, translated, en) : line(key, en, en, 'en');
}
const listen = (mode: ListenMode = 'normal', fresh = true, quietAfter?: number): Effect =>
  quietAfter === undefined ? { type: 'listen', mode, fresh } : { type: 'listen', mode, fresh, quietAfter };

/** Ask a question: remembered so "dobara" and resume can repeat it. */
function ask(s: MachineState, phase: Phase, effects: Effect[], mode: ListenMode = 'normal'): Step {
  const state = { ...s, phase, paused: false, offeredRepeat: false, heard: false, lastQuestion: effects };
  return { state, effects: [...effects, listen(mode)] };
}

/** Say the current question again. Once she has started her story, that is "anything else?". */
function repeat(s: MachineState, lead: Effect[] = []): Step {
  if (s.phase === 'open' && s.heard) {
    const more = say(s, 'anything_else');
    return { state: { ...s, moreAsked: true, lastQuestion: [more] }, effects: [...lead, more, listen('normal', true, QUIET_AFTER_PROMPT)] };
  }
  return { state: s, effects: [...lead, ...s.lastQuestion, listen('normal', true, s.heard ? QUIET_AFTER_PROMPT : undefined)] };
}

// ---------- voice commands (v4 4.9) ----------

const CMD_PAUSE = ['pause', 'pause the intake', 'ruko', 'ruk jao', 'rukiye', 'stop', 'रुको', 'रुकिए', 'ருகோ', 'நிறுத்து', 'থামো', 'थांबा'];
const CMD_REPEAT = ['dobara', 'dubara', 'phir se boliye', 'phir se bolo', 'fir se', 'repeat', 'दोबारा', 'फिर से बोलिए', 'फिर से', 'மீண்டும்', 'আবার', 'पुन्हा'];
const CMD_QUIT = ['cancel the intake', 'quit', 'band karo', 'band kar do', 'band kijiye', 'बंद करो', 'बंद कर दो', 'बंद कीजिए', 'நிறுத்துங்கள்', 'বন্ধ করো', 'बंद करा'];
const THINK = ['soch leti', 'soch ke', 'soch kar', 'sochne do', 'ruko zara', 'ruko jara', 'ek minute', 'thoda time', 'time chahiye', 'सोच लेती', 'सोच के', 'रुको ज़रा', 'एक मिनट', 'थोड़ा टाइम', 'யோசிக்கிறேன்', 'ভেবে দেখি', 'विचार करते'];
// These must be the whole utterance: "bukhar nahi" is an answer, not "I am done".
const FINISHED = ['அவ்வளவுதான்', 'அவ்வளவு தான்', 'এইটুকুই', 'এইটুকু', 'एवढंच', 'एवढेच', 'bas', 'bas itna', 'itna hi', 'bas itna hi', 'bas itna hi tha', 'that is all', 'aur kuch nahi', 'बस', 'बस इतना', 'इतना ही', 'बस इतना ही', 'बस इतना ही था', 'और कुछ नहीं', 'बस्स', 'bas itna hi hai', 'बस इतना ही है', 'इतना ही है'];
const NOTHING = ['nahi', 'nahin', 'no', 'ji nahi', 'kuch nahi', 'नहीं', 'जी नहीं', 'कुछ नहीं', 'இல்லை', 'இல்லே', 'না', 'नाही'];
const WITHDRAW = ['wapas lo', 'wapas le lo', 'wapas lena', 'wapas', 'mat bhejo', 'hata do', 'cancel', 'वापस लो', 'वापस ले लो', 'वापस', 'मत भेजो', 'हटा दो', 'திரும்பப் பெறு', 'ফিরিয়ে নাও', 'परत घ्या'];
const ADD_MORE = ['kuch aur batana', 'aur batana', 'aur kuch batana', 'add', 'batana hai', 'कुछ और बताना', 'और बताना', 'बताना है', 'இன்னும் சொல்ல', 'আরও বলব', 'अजून सांगायचं'];

function isOnly(text: string, words: string[]): boolean {
  const t = normalise(text);
  return words.some((w) => {
    const p = normalise(w);
    return t === p || t.startsWith(`${p} `) || t.endsWith(` ${p}`);
  });
}

/** English ways of saying it, often with more after: "that's all, you can proceed". */
const DONE_IN_ENGLISH = ["that's all", "that's it", 'that is all', 'that is it', 'nothing else'];

/** Starts with one of the phrases, as whole words: "bas itna hi hai ji" starts with "bas itna hi hai". */
function startsWithPhrase(text: string, phrases: string[]): boolean {
  const t = normalise(text);
  return phrases.some((p) => {
    const q = normalise(p);
    return t === q || t.startsWith(`${q} `);
  });
}

/**
 * "bas", "nahi, bas itna hi hai", "aur kuch nahi hai", "that's all": she has finished. A short reply that
 * starts with a finishing phrase counts too, unless the rules find something in it ("bas pet mein dard hai").
 */
function isDone(text: string): boolean {
  const rest = text.replace(/^\s*(nahi|nahin|no|नहीं|नही)[\s,.।]+/i, '');
  const t = normalise(rest);
  if (isWhole(rest, FINISHED) || (wordCount(rest) <= 7 && DONE_IN_ENGLISH.some((p) => t.startsWith(normalise(p))))) return true;
  return wordCount(rest) <= 5 && startsWithPhrase(rest, FINISHED) && !saysSomething(rest);
}

/** Small words that can trail a bare "no": "kuch nahi hai", "nahi ji". */
const TRAILING = ['hai', 'ji', 'है', 'जी'];

/** "nahi", "kuch nahi hai", "nahi ji": nothing to add. Never an answer that says something ("badboo nahi hai"). */
function isNothing(text: string): boolean {
  if (isWhole(text, NOTHING)) return true;
  const words = normalise(text).split(' ').filter(Boolean);
  while (words.length > 1 && TRAILING.map(normalise).includes(words[words.length - 1])) words.pop();
  return isWhole(words.join(' '), NOTHING);
}

/** Words that may go with a command. "bleeding stop" is a symptom, not one. */
const AROUND_COMMAND = ['ji', 'na', 'please', 'ab', 'app', 'ek', 'bar', 'baar', 'zara', 'jara', 'boliye', 'bolo', 'kijiye', 'जी', 'ना', 'अब', 'एक', 'बार', 'बोलिए', 'बोलो'];

function isCommand(text: string, words: string[]): boolean {
  const t = ` ${normalise(text)} `;
  return words.some((w) => {
    const p = ` ${normalise(w)} `;
    if (!t.includes(p)) return false;
    const rest = t.replace(p, ' ').split(' ').filter(Boolean);
    return rest.every((r) => AROUND_COMMAND.some((a) => normalise(a) === r));
  });
}

function command(text: string): 'pause' | 'repeat' | 'quit' | null {
  if (wordCount(text) > 4) return null;
  if (isCommand(text, CMD_QUIT)) return 'quit';
  if (isOnly(text, ['ruko zara', 'ruko jara', 'रुको ज़रा'])) return null; // "wait a bit" is a think request
  if (isCommand(text, CMD_PAUSE)) return 'pause';
  if (isCommand(text, CMD_REPEAT)) return 'repeat';
  return null;
}

// "I am not alone", or someone named as near her.
const NOT_ALONE = ['akeli nahi', 'akele nahi', 'akeli nahin', 'abhi nahi', 'sath mein hai', 'sath mein hain', 'sath mein baithe', 'sath mein baithi', 'pas mein hai', 'pas mein hain', 'pas mein baithe', 'pas baithe', 'baithe hain', 'baithi hain', 'koi hai yahan',
  'अकेली नहीं', 'अकेले नहीं', 'अभी नहीं', 'साथ में है', 'साथ में हैं', 'साथ में बैठे', 'पास में बैठे', 'बैठे हैं', 'बैठी हैं', 'not alone', 'just walked in', 'came into the room', 'came in', 'cannot speak privately', "can't speak privately",
  'someone came', 'someone entered', 'not private', 'not in private', 'cannot talk now', "can't talk now", 'cannot talk privately',
  'husband is with me', 'husband is beside me', 'husband is here', 'husband is nearby', 'husband yahin', 'aa gaya', 'aa gaye', 'बात नहीं कर सकती', 'आ गए', 'यहीं बैठे',
  'கணவர் அருகில்', 'கணவர் வந்து', 'பேச முடியாது', 'স্বামী পাশে', 'স্বামী এসে', 'কথা বলতে পারব না',
  'पती जवळ', 'पती आले', 'बोलता येणार नाही'];

/** "wapas nahi lena", "cancel mat karo": she is telling us to keep it. */
export function privacyStop(text: string): boolean {
  return command(text) === 'pause' || hasAny(normalise(text), NOT_ALONE);
}

function keepsIt(text: string): boolean {
  const rest = normalise(text.replace(/^\s*(nahi|nahin|no|नहीं|नही)[\s,.।]+/i, '')).replace(normalise('mat bhejo'), ' ').replace(normalise('मत भेजो'), ' ');
  return hasNegation(rest) || ` ${rest} `.includes(' mat ') || ` ${rest} `.includes(` ${normalise('मत')} `);
}

function isWhole(text: string, phrases: string[]): boolean {
  const t = normalise(text);
  return phrases.some((p) => normalise(p) === t);
}

// ---------- flow helpers ----------

/** Adds what she said. Chunks split by pauses stay one answer, so it can be quoted whole. */
function collect(s: MachineState, phase: Phase, text: string): Step {
  const before = s.data.utterances;
  const utterances = s.heard ? [...before.slice(0, -1), joinSpeechChunks(before[before.length - 1], text)] : [...before, text];
  const lastQuestion = phase === 'open' ? [say(s, 'anything_else')] : s.lastQuestion;
  // A chunk joined to the one before it changes that utterance, so its translation is asked for again.
  const english = [...(s.data.english ?? [])];
  if (s.heard) english[before.length - 1] = undefined;
  const answers = phase === 'invite' && !s.heard && s.askingItems.length
    ? [...(s.data.answers ?? []), { index: before.length, itemIds: s.askingItems }]
    : s.data.answers;
  const joined: MachineState = { ...s, phase, heard: true, lastQuestion, data: { ...s.data, utterances, answers, english } };
  const asked = askEnglish(joined);
  const state = asked.state;
  // An urgent symptom is not announced while she is still talking: the doctor's brief carries the flag
  // (urgent_flag, from every red-flag rule), and she hears the same-day-care line at the read-back.
  return { state, effects: [listen('normal', true, QUIET_AFTER), ...asked.effects] };
}

/** Does the rules' reading of this utterance need her words in English? */
function wantsEnglish(s: MachineState, index: number): boolean {
  const text = s.data.utterances[index];
  if (!s.ai || !text || s.data.english?.[index] !== undefined) return false;
  // Hindi (and Hinglish) the rules know; anything else, or Hindi they could read nothing from, is translated.
  return s.spoken !== 'hi' || !saysSomething(text);
}

/** Asks for the English of every utterance that has none yet. It comes back in the background. */
function askEnglish(s: MachineState): { state: MachineState; effects: Effect[] } {
  const effects: Effect[] = [];
  const english = [...(s.data.english ?? [])];
  s.data.utterances.forEach((text, index) => {
    if (!wantsEnglish({ ...s, data: { ...s.data, english } }, index)) return;
    english[index] = ''; // on its way
    effects.push({ type: 'toEnglish', index, text, lang: s.spoken });
  });
  return { state: effects.length ? { ...s, data: { ...s.data, english } } : s, effects };
}

/** She has finished this answer: move to the next step. */
function advance(s: MachineState): Step {
  if (s.phase === 'open') {
    if (s.moreAsked) return toFollowUp(s);
    const more = say(s, 'anything_else');
    // `heard` stays true, so quiet after this question also moves on.
    return { state: { ...s, moreAsked: true, lastQuestion: [more] }, effects: [more, listen('normal', true, QUIET_AFTER_PROMPT)] };
  }
  if (s.phase === 'invite') return toFollowUp(s);
  return toReadback(s);
}

/** The follow-up question in the language she speaks: for the four hand-written ones the builder's own text. */
function followUpLine(s: MachineState, next: NonNullable<ReturnType<typeof buildFollowUp>>): Effect {
  if (isCore(s.spoken)) return line('followup', next.text, next.en);
  if (s.spoken === 'en') return line('followup', next.en, next.en, 'en');
  const questions = next.itemIds.map(id => s.extra['ask_' + id]);
  const intro = s.extra.followup_intro;
  return s.extraFor === s.spoken && intro && questions.every(Boolean)
    ? line('followup', [intro, ...questions].join(' '), next.en)
    : line('followup', next.en, next.en, 'en');
}

function toFollowUp(s: MachineState): Step {
  // The first time, the model reads her story, so the question fits what she said in any language.
  if (s.ai && s.data.understood === undefined && s.data.utterances.length && !s.askedGroups.length) {
    return { state: { ...s, phase: 'reading', paused: false, heard: false }, effects: [{ type: 'understand', utterances: s.data.utterances, lang: s.spoken }] };
  }
  const next = buildFollowUp(coverageOf(s.data), s.lang, s.askedGroups);
  if (!next) return toRegather(s);
  return ask({ ...s, askedGroups: [...s.askedGroups, next.group], askingItems: next.itemIds }, 'invite', [followUpLine(s, next)]);
}

function toRegather(s: MachineState): Step {
  if (s.regatherOffers >= 1) return toReadback(s);
  return ask({ ...s, regatherOffers: 1 }, 'regather', [say(s, 'regather')]);
}

function readbackEffects(s: MachineState): Effect[] {
  const brief = buildBrief(s.data, s.appointmentId);
  return [
    say(s, 'summary_intro'),
    line('summary', brief.summary_patient, brief.summary_en, s.summaryLang),
    say(s, 'summary_outro'),
  ];
}

/**
 * The read-back. In a language the app has no summary sentences for, the English summary is translated
 * for her first (and again whenever she changes something), so she hears it in her own language.
 */
function readbackAsk(s: MachineState, lead: Effect[] = []): Step {
  const brief = buildBrief(s.data, s.appointmentId);
  if (s.spoken === 'en' && s.data.patientText === undefined) {
    return readbackAsk({ ...s, data: { ...s.data, patientText: brief.summary_en }, summaryLang: 'en' }, lead);
  }
  if (s.ai && !isCore(s.spoken) && s.spoken !== 'en' && s.data.patientText === undefined) {
    return {
      state: { ...s, phase: 'translating', paused: false, heard: false, resume: 'readback' },
      effects: [...lead, { type: 'translate', lang: s.spoken, fixed: false, items: [{ key: 'summary', text: brief.summary_en }], rest: [] }],
    };
  }
  const step = ask(s, 'readback', readbackEffects(s));
  return { state: step.state, effects: [...lead, ...step.effects] };
}

function toReadback(s: MachineState): Step {
  if (s.adding && !s.data.utterances.length) return end(s, 'not_sent', 'not_sent');
  const effects: Effect[] = [];
  let next = s;
  if (!s.urgentSaid && derive(s.data).flags.length) {
    effects.push(say(s, 'urgent'));
    next = { ...s, urgentSaid: true };
  }
  // With a model, it reads her words first. The urgent line never waits for it.
  if (next.ai && next.data.ai === undefined && next.data.utterances.length) {
    // The names the rules already use, so the model's record can match them.
    const known = derive(next.data).terms.map((t) => t.clinical_term);
    return {
      state: { ...next, phase: 'summarising', paused: false, heard: false },
      effects: [...effects, { type: 'enrich', utterances: next.data.utterances, lang: next.spoken, known }],
    };
  }
  return readbackAsk(next, effects);
}

function end(s: MachineState, key: string | null, outcome: Extract<Effect, { type: 'ended' }>['outcome']): Step {
  const fresh = initialState(s.lang, s.appointmentId, s.ai);
  const effects: Effect[] = [];
  if (key) effects.push(say(s, key));
  effects.push({ type: 'ended', outcome });
  // The transcript is cleared from memory here.
  return { state: { ...fresh, phase: 'idle' }, effects };
}

// ---------- booking: two times are offered, she names one ----------

const SLOT_WORDS = [
  ['pehla', 'pahla', 'pehle', 'subah', 'savere', 'morning', 'das baje', 'das', '10', 'पहला', 'पहले', 'सुबह', 'सवेरे', 'दस', 'सकाळी', 'पहिला', 'पहिली', 'दहा', 'காலை', 'பத்து', 'முதல்', 'সকাল', 'সকালে', 'দশটা', 'প্রথম', '१०', '১০'],
  ['doosra', 'dusra', 'doosre', 'shaam', 'sham', 'evening', 'afternoon', 'chaar', 'char baje', '4', 'दूसरा', 'दूसरे', 'शाम', 'चार', 'दोपहर', 'संध्याकाळी', 'दुसरा', 'दुसरी', 'மாலை', 'நான்கு', 'இரண்டாவது', 'বিকেল', 'বিকেলে', 'চারটে', 'দ্বিতীয়', '४', '৪'],
];

function chooseSlot(s: MachineState, text: string): Step {
  const t = normalise(text);
  // "subah nahi" names a time she does not want.
  const matches = SLOT_WORDS.map(words => words.map(normalise).find(w => (' ' + t + ' ').includes(' ' + w + ' ')));
  const [first, second] = matches.map(word => {
    if (!word) return false;
    const [before, after] = (' ' + t + ' ').split(' ' + word + ' ');
    if (/(?:^| )(?:not|no|never)$/.test(before.trim())) return false;
    if (/^(?:nahi|nahin|नहि|नहिं|नको|नाही|வேண்டாம்|নয়|নয়|না)(?: |$)/u.test(after.trim())) return false;
    return matches.every(Boolean) || !hasNegation(t);
  });
  if (first !== second) {
    const slot = first ? 0 : 1;
    return { state: { ...s, phase: 'booking', slot }, effects: [{ type: 'book', slot: BOOKING_SLOTS[slot] }] };
  }
  // Neither or both: ask once more, then go back to the consent question rather than guess a time.
  if (s.slotTries >= 1) return ask({ ...s, slotTries: 0 }, 'readback', [say(s, 'no_slot'), ...readbackEffects(s)]);
  return ask({ ...s, slotTries: s.slotTries + 1 }, 'slot', [say(s, 'slot_again')]);
}

function send(s: MachineState): Step {
  if (s.needsBooking) return ask({ ...s, slotTries: 0 }, 'slot', [say(s, 'offer_slots')]);
  const brief = buildBrief(s.data, s.appointmentId);
  return { state: { ...s, phase: 'sending' }, effects: [{ type: s.adding ? 'add' : 'approve', brief }] };
}

// ---------- the reducer ----------

export function step(s: MachineState, ev: Event): Step {
  // Speaker detection is temporarily advisory. An explicit privacy stop still pauses immediately.
  if (ev.type === 'secondVoice') return { state: s, effects: [] };
  const helperBusy = canPauseHelper(s.phase);
  const requestedStop = ev.type === 'utterance' && privacyStop(ev.text);
  if (!s.paused && helperBusy && (ev.type === 'tap' || requestedStop)) {
    return { state: { ...s, paused: true }, effects: [{ type: 'stop' }] };
  }
  if (ev.type === 'tap') {
    if (s.paused) {
      const awake = { ...s, paused: false };
      if (s.phase === 'reading') return toFollowUp(awake);
      if (s.phase === 'summarising') return toReadback(awake);
      if (s.phase === 'understanding' && s.pending) return classifyStep({ ...awake, phase: s.pending.phase }, s.pending.text, s.pending.interrupted, s.pending.switched);
      if (s.phase === 'translating' && s.resume === 'readback') return readbackAsk(awake);
      if (s.phase === 'translating' && s.resume) return withLines({ ...awake, extraFor: undefined }, s.resume);
      return repeat(awake, [say(s, 'resume')]);
    }
    if (s.phase === 'idle') return { state: { ...s, phase: 'checking' }, effects: [{ type: 'fetchStatus' }] };
    if (s.phase === 'waitAlone') return ask(s, 'open', [say(s, 'open_question')]);
    // Tapping during the conversation pauses it, like "ruko".
    if (!BUSY.includes(s.phase)) {
      return { state: { ...s, paused: true }, effects: [{ type: 'stop' }] };
    }
    return { state: s, effects: [] };
  }

  if (s.paused) return { state: s, effects: [] };

  // The app's lines in her language (or her summary in it) have come. They are kept even while paused.
  if (ev.type === 'lines') {
    if (ev.lang !== s.spoken) return { state: s, effects: [] }; // for a language she has left
    const same = s.extraFor === ev.lang;
    const st: MachineState = { ...s, extra: { ...(same ? s.extra : {}), ...ev.lines }, missing: [...(same ? s.missing : []), ...(ev.failed ?? [])], extraFor: ev.lang };
    if (st.paused || st.phase !== 'translating' || !st.resume) return { state: st, effects: [] };
    const awaited = AWAITED[st.resume];
    // Another batch (the rest of the lines) is not what she is waiting for.
    if (!(awaited in ev.lines) && !ev.failed?.includes(awaited)) return { state: st, effects: [] };
    return resumeAfterLines(st, ev.lines);
  }

  // Her words in English have come. Kept even while paused. If she has added to that utterance since, it is stale.
  if (ev.type === 'english') {
    if (s.data.utterances[ev.index] !== ev.source) return { state: s, effects: [] };
    const english = [...(s.data.english ?? [])];
    english[ev.index] = ev.text;
    return { state: { ...s, data: { ...s.data, english } }, effects: [] };
  }

  // The model has read her story: now the follow-up, chosen from what she said and what it found.
  if (ev.type === 'understood') {
    if (s.phase !== 'reading') return { state: s, effects: [] };
    return toFollowUp({ ...s, phase: 'open', data: { ...s.data, understood: ev.result } });
  }

  if (ev.type === 'classified') {
    if (s.phase !== 'understanding' || !s.pending) return { state: s, effects: [] };
    const p = s.pending;
    const st: MachineState = { ...s, phase: p.phase, pending: undefined };
    if (p.kind === 'greeting') return greetingIntent(st, p, ev.intent);
    // The model could not be asked: the rules read it as well as they can.
    return ev.intent === null ? byRules(st, p.text, p.interrupted) : actOnIntent(st, p.text, ev.intent, p.interrupted);
  }

  if (ev.type === 'enriched') {
    if (s.phase !== 'summarising') return { state: s, effects: [] };
    return toReadback({ ...s, data: { ...s.data, ai: ev.result } });
  }

  if (ev.type === 'status') {
    if (s.phase !== 'checking') return { state: s, effects: [] };
    const st = ev.status;
    if (st?.status === 'locked') return ask({ ...s, data: emptyIntake(s.lang), adding: true }, 'postMenu', [say(s, 'post_menu')]);
    if (st?.status === 'none' && st.closed) return end(s, 'closed', 'locked');
    if (st?.status === 'unlocked') return end(s, 'locked_out', 'locked');
    return ask({ ...s, data: emptyIntake(s.lang), needsBooking: Boolean(st?.unbooked) }, 'greeting', [say(s, 'greeting')]);
  }

  if (ev.type === 'booked') {
    if (s.phase !== 'booking') return { state: s, effects: [] };
    if (!ev.ok) return ask({ ...s, phase: 'readback' }, 'readback', [say(s, 'send_failed')]);
    const sent = send({ ...s, needsBooking: false });
    return { state: sent.state, effects: [say(s, `booked_${s.slot}`), ...sent.effects] };
  }

  if (ev.type === 'approved') {
    if (s.phase !== 'sending') return { state: s, effects: [] };
    if (ev.ok) return end(s, 'sent', 'sent');
    // A cancelled or past appointment is not "the doctor already has it".
    if (ev.conflict && ev.reason === 'closed') return end(s, 'appointment_closed', 'closed');
    if (ev.conflict) return end(s, 'locked_out', 'locked');
    return ask({ ...s, phase: 'readback' }, 'readback', [say(s, 'send_failed')]);
  }

  if (ev.type === 'withdrawn') {
    if (s.phase !== 'withdrawing') return { state: s, effects: [] };
    if (ev.ok) return end(s, 'withdrawn', 'withdrawn');
    if (ev.conflict) return end(s, 'locked_out', 'locked');
    // No answer from the server: nothing changed there, so she can try again.
    return ask({ ...s, phase: 'postMenu' }, 'postMenu', [say(s, 'network_failed')]);
  }

  if (ev.type === 'silence') {
    if (s.phase === 'think') {
      if (ev.seconds >= 120) return ask(s, 'thinkCheck', [say(s, 'think_check')]);
      return { state: s, effects: [] };
    }
    if (BUSY.includes(s.phase)) return { state: s, effects: [] };
    if (s.heard) return advance(s);
    if (ev.seconds >= 45) return { state: { ...s, paused: true }, effects: [{ type: 'stop' }] };
    if (ev.seconds >= 20) return { state: { ...s, offeredRepeat: true }, effects: [say(s, 'silence_20'), listen('normal', false)] };
    if (ev.seconds >= 8) return { state: s, effects: [say(s, 'silence_8'), listen('normal', false)] };
    return { state: s, effects: [] };
  }

  // ev.type === 'utterance'
  const text = ev.text.trim();
  if (!text) return { state: s, effects: [] };
  if (!BUSY.includes(s.phase) && s.phase !== 'greeting' && hasAny(normalise(text), NOT_ALONE)) {
    return { state: { ...s, paused: true }, effects: [{ type: 'stop' }] };
  }
  if (BUSY.includes(s.phase)) return { state: s, effects: [] };

  const cmd = command(text);
  if (cmd === 'quit') return end(s, s.adding ? 'kept' : 'discarded', 'discarded'); // what was sent earlier stays sent
  if (cmd === 'pause') return { state: { ...s, paused: true }, effects: [{ type: 'stop' }] };
  if (cmd === 'repeat') return repeat(s);
  if (s.offeredRepeat && isYes(text) && wordCount(text) <= 3) {
    return repeat({ ...s, offeredRepeat: false });
  }

  // Reply in the language she speaks: the starting one is only a guess from her location. A speech
  // service's own judgement (any of the languages it can hear) counts when the reply is long enough to
  // judge by. The language only changes while she is still answering the first questions.
  const said = ev.lang && languageOf(ev.lang) && wordCount(text) >= 3 ? ev.lang : detectLanguage(text, s.spoken);
  const target = languageOf(said);
  const mayChange = s.phase === 'greeting' || s.phase === 'open' || s.phase === 'readback' || s.phase === 'edit';
  const switched = mayChange && target !== undefined && target.code !== 'en' && target.code !== s.spoken;
  const st: MachineState = { ...(switched ? switchTo(s, target.code) : s), offeredRepeat: false };

  const r = route(st, text, ev.interrupted === true, switched);
  // A language she moved to in the middle of the conversation: its lines are fetched in the background.
  if (switched && needLines(r.state)) {
    const asked = requestLines(r.state);
    return { state: asked.state, effects: [asked.effect, ...r.effects] };
  }
  return r;
}

// ---------- which of her languages, and how its lines get here ----------

/** The lines asked for first, because she is waiting for one of them. The rest follow in the background. */
const FIRST_KEYS = ['greeting', 'open_question', 'not_alone'];
/** The line each wait is for. */
const AWAITED: Record<Resume, string> = { greeting: 'greeting', open: 'open_question', not_alone: 'not_alone', readback: 'summary' };

const lineItems = (keys: string[]): TranslateItem[] => keys.map((key) => ({ key, text: fillDoctor(LINES[key].en, 'en') }));

/** She speaks a language the app has no lines of its own for, and has not asked for them yet. */
function needLines(s: MachineState): boolean {
  return s.ai && !isCore(s.spoken) && s.spoken !== 'en' && s.extraFor !== s.spoken;
}

function requestLines(s: MachineState): { state: MachineState; effect: Effect } {
  const first = FIRST_KEYS;
  const rest = Object.keys(LINES).filter((k) => !first.includes(k));
  return {
    state: { ...s, extra: {}, missing: [], extraFor: s.spoken },
    effect: { type: 'translate', lang: s.spoken, fixed: true, items: lineItems(first), rest: lineItems(rest) },
  };
}

/** She speaks `code` now. Its lines are not asked for here: that is `requestLines`. */
function switchTo(s: MachineState, code: string): MachineState {
  const info = languageOf(code)!;
  return {
    ...s,
    spoken: info.code,
    lang: info.rules,
    extra: {},
    missing: [],
    extraFor: undefined,
    summaryLang: undefined,
    data: { ...s.data, lang: info.rules, spokenName: isCore(info.code) ? undefined : info.name, patientText: undefined },
  };
}

/** Her language has no lines of its own, and this one has neither come nor failed. */
function waitsFor(s: MachineState, key: string): boolean {
  if (!s.ai || isCore(s.spoken) || s.spoken === 'en') return false;
  return !(s.extraFor === s.spoken && (key in s.extra || s.missing.includes(key)));
}

/**
 * Do `resume` now, or wait for the line it needs. The lines may be asked for here, or may already be on
 * their way from the moment she first spoke the language: either way nothing is said in the wrong language.
 */
function withLines(s: MachineState, resume: Resume): Step {
  if (waitsFor(s, AWAITED[resume])) {
    const asked = needLines(s) ? requestLines(s) : undefined;
    return { state: { ...(asked?.state ?? s), phase: 'translating', paused: false, heard: false, resume }, effects: asked ? [asked.effect] : [] };
  }
  return resumeNow(s, resume);
}

function resumeNow(s: MachineState, resume: Resume): Step {
  const st: MachineState = { ...s, resume: undefined };
  switch (resume) {
    case 'greeting':
      return ask(st, 'greeting', [say(st, 'greeting')]);
    case 'open':
      return ask(st, 'open', [say(st, 'open_question')]);
    case 'not_alone':
      return { state: { ...st, phase: 'waitAlone' }, effects: [say(st, 'not_alone'), { type: 'ended', outcome: 'not_alone' }] };
    case 'readback':
      return readbackAsk(st);
  }
}

/** The translation she was waiting for has come (or could not be done: the English line is used instead). */
function resumeAfterLines(s: MachineState, lines: Record<string, string>): Step {
  const resume = s.resume!;
  if (resume !== 'readback') return resumeNow(s, resume);
  const summary = lines.summary;
  const brief = buildBrief(s.data, s.appointmentId);
  const next: MachineState = { ...s, resume: undefined, data: { ...s.data, patientText: summary ?? brief.summary_en }, summaryLang: summary ? undefined : 'en' };
  return ask(next, 'readback', readbackEffects(next));
}

// ---------- understanding a reply ----------

export const canPauseHelper = (phase: Phase) => ['reading', 'summarising', 'understanding', 'translating'].includes(phase);
const BUSY: Phase[] = ['idle', 'checking', 'waitAlone', 'booking', 'sending', 'withdrawing', 'summarising', 'understanding', 'translating', 'reading'];
/** A reply this long is her telling it, whatever the language. The model is not asked. */
const LONG_REPLY = 12;

/** The model reads what she meant, because the rules know no words in her language. */
function modelLed(s: MachineState): boolean {
  return s.ai && !isCore(s.spoken) && s.spoken !== 'en';
}

function kindOf(phase: Phase): IntentKind {
  if (phase === 'greeting') return 'greeting';
  if (phase === 'readback' || phase === 'edit') return 'confirm';
  if (phase === 'postMenu') return 'menu';
  return 'answer';
}

function route(st: MachineState, text: string, interrupted: boolean, switched: boolean): Step {
  if (st.awaitingRemoval) return applyAndReread(st, isRemoval(text) ? text : 'remove ' + text);
  if (st.phase === 'greeting') return greetingReply(st, text, switched);
  if (modelLed(st)) {
    const kind = kindOf(st.phase);
    if (wordCount(text) >= LONG_REPLY) return actOnIntent(st, text, kind === 'confirm' ? 'correction' : 'answer', interrupted);
    return classifyStep(st, text, interrupted, switched);
  }
  return byRules(st, text, interrupted);
}

function classifyStep(st: MachineState, text: string, interrupted: boolean, switched: boolean): Step {
  const kind = kindOf(st.phase);
  return {
    state: { ...st, phase: 'understanding', paused: false, pending: { text, interrupted, phase: st.phase, kind, switched } },
    effects: [{ type: 'classify', kind, text, lang: st.spoken }],
  };
}

/**
 * Her answer to "are you alone?". The rules read the four languages they know; when they cannot tell, and
 * a model is there, it is asked. Nothing is carried on from an answer that could not be understood: the
 * next questions are private, so it asks again, in the language she answered in.
 */
function greetingReply(st: MachineState, text: string, switched: boolean): Step {
  // A request to wait beats an answer: "wait, yes I am alone" pauses. The same route as "someone is with me".
  if (asksToWait(text)) return withLines(st, 'not_alone');
  const alone = aloneAnswer(text);
  // Judged by what it says, not its length: "nahi, mere pati abhi mere saath baithe hain" stops the
  // intake, while a story that happens to say "saath mein" ("khujli ke saath mein jalan") is kept.
  const story = describesComplaint(text);
  const someoneNear = hasAny(normalise(text), NOT_ALONE);
  if (someoneNear || (alone === 'not_alone' && (!story || isNo(text)))) return withLines(st, 'not_alone');
  // She may start describing the problem straight away, even after saying she is alone.
  if (story) return collect(st, 'open', text);
  if (alone === 'alone') return withLines(st, 'open');
  if (st.ai && !hasAny(normalise(text), ['cricket', 'क्रिकेट', 'கிரிக்கெட்', 'ক্রিকেট'])) return classifyStep(st, text, false, switched);
  return greetingAgain(st);
}

/** Words that ask the app to wait, anywhere in a reply (not "stop", which can be part of a story: "the pain does not stop"). */
const WAIT = ['wait', 'hold on', 'one minute', 'one second', 'just a moment', 'ruko', 'rukiye', 'ruk jao', 'ek minute', 'thoda ruko', 'ठहरो', 'रुको', 'रुकिए', 'एक मिनट'];
const asksToWait = (text: string) => hasAny(normalise(text), WAIT);

/** The reply could not be understood: ask again, in the language she answered in. After two tries, stop. */
function greetingAgain(st: MachineState): Step {
  const tries = st.greetingTries + 1;
  return withLines({ ...st, greetingTries: tries }, tries >= 3 ? 'not_alone' : 'greeting');
}

/**
 * The model's route for her reply to "are you alone?": go on, pause, say it again, or (she skipped the
 * question and started telling her problem) go on with her words kept. Anything else, and a model that could
 * not be asked, means ask again: the next questions are private, so it never goes on unless it is sure.
 */
function greetingIntent(st: MachineState, pending: NonNullable<MachineState['pending']>, intent: string | null): Step {
  if (intent === 'proceed') return withLines(st, 'open');
  if (intent === 'pause') return withLines(st, 'not_alone');
  if (intent === 'story' && (modelLed(st) || describesComplaint(pending.text))) return collect(st, 'open', pending.text);
  return greetingAgain(st);
}

/** What the model said she meant, acted on exactly as the rules' reading of the four languages is. */
function actOnIntent(st: MachineState, text: string, intent: string, interrupted: boolean): Step {
  if (intent === 'quit') return end(st, 'discarded', 'discarded');
  if (intent === 'pause') return { state: { ...st, paused: true }, effects: [{ type: 'stop' }] };
  if (intent === 'repeat') return repeat(st);
  if (st.offeredRepeat && intent === 'yes') return repeat({ ...st, offeredRepeat: false });
  const finished = intent === 'done' || intent === 'nothing';

  switch (st.phase) {
    case 'open':
      if (finished) return st.data.utterances.length ? toFollowUp(st) : { state: st, effects: [listen()] };
      return collect(st, 'open', text);
    case 'invite':
      if (intent === 'done') return toRegather(st);
      if (intent === 'nothing') return toFollowUp(st);
      return collect(st, 'invite', text);
    case 'regather':
    case 'thinkCheck':
      if (intent === 'think') return { state: { ...st, phase: 'think', heard: false, lastQuestion: [say(st, 'think_check')] }, effects: [listen('think')] };
      if (st.phase === 'thinkCheck' && intent === 'yes') return ask(st, 'regather', [say(st, 'go_ahead')]);
      if (finished) return toReadback(st);
      return collect(st, st.phase, text);
    case 'think':
      if (finished) return toReadback(st);
      return collect(st, 'regather', text);
    case 'readback':
    case 'edit':
      // A "yes" spoken over the summary is not consent: she has not heard the question yet.
      if (intent === 'yes' && interrupted) return { state: { ...st, phase: 'readback' }, effects: [say(st, 'summary_outro'), listen()] };
      if (intent === 'yes') return st.phase === 'readback' && isConsent(text) ? send(st) : clarifyConsent(st);
      if (intent === 'no' && st.phase === 'readback') return ask(st, 'edit', [say(st, 'what_change')]);
      if (intent === 'remove' || intent === 'correction' || intent === 'no') return applyAndReread(st, text);
      return clarifyConsent(st);
    case 'postMenu':
      if (intent === 'add' && !keepsIt(text)) return toFollowUp({ ...st, regatherOffers: 0, askedGroups: [] });
      if (intent === 'withdraw') return { state: { ...st, phase: 'withdrawing' }, effects: [{ type: 'withdraw' }] };
      return ask(st, 'postMenu', [say(st, 'not_understood')]);
    default:
      return { state: st, effects: [] };
  }
}

/** The rules' reading of her reply, for the four languages they know (and English). */
function byRules(st: MachineState, text: string, interrupted: boolean): Step {
  // A "haan" spoken over the summary is not consent: she has not heard the question yet.
  if (interrupted && (st.phase === 'readback' || st.phase === 'edit') && (isYes(text) || isConsent(text)) && !isRemoval(text)) {
    return { state: { ...st, phase: 'readback' }, effects: [say(st, 'summary_outro'), listen()] };
  }

  switch (st.phase) {
    case 'open':
      if (isDone(text) || isNothing(text)) {
        return st.data.utterances.length ? toFollowUp(st) : { state: st, effects: [listen()] };
      }
      return collect(st, 'open', text);
    case 'invite':
      // "bas" ends the follow-ups; a bare "nahi" only skips this one. "nahi hai" is kept as her answer:
      // to "does it smell?" it is a reply, and the doctor sees it was answered.
      if (isDone(text)) return toRegather(st);
      if (isWhole(text, NOTHING)) return toFollowUp(st);
      return collect(st, 'invite', text);
    case 'regather':
    case 'thinkCheck': {
      if (hasAny(normalise(text), THINK) && wordCount(text) <= 6) {
        return { state: { ...st, phase: 'think', heard: false, lastQuestion: [say(st, 'think_check')] }, effects: [listen('think')] };
      }
      if (st.phase === 'thinkCheck' && isYes(text) && wordCount(text) <= 3) {
        return ask(st, 'regather', [say(st, 'go_ahead')]);
      }
      if (isDone(text) || isNothing(text)) return toReadback(st);
      return collect(st, st.phase, text);
    }
    case 'think':
      // She started speaking during the wait: that is her addition.
      if (isDone(text) || isNothing(text)) return toReadback(st);
      return collect(st, 'regather', text);
    case 'readback': {
      if (isRemoval(text) && !['mat bhejo', 'मत भेजो'].map(normalise).includes(normalise(text))) return applyAndReread(st, text);
      // Only a plain yes sends it. "haan lekin do mahine se hai" corrects the summary: not consent yet.
      if (isConsent(text) && !isRemoval(text) && !yesWithCorrection(text)) return send(st);
      if (isYes(text) && !isRemoval(text) && yesWithCorrection(text)) return applyAndReread(st, text);
      if (isNo(text) && wordCount(text) <= 3) return ask(st, 'edit', [say(st, 'what_change')]);
      if (saysSomething(text)) return applyAndReread(st, text);
      return isYes(text) ? ask(st, 'readback', [say(st, 'summary_outro')]) : clarifyConsent(st);
    }
    case 'edit': {
      // After "kya badalna hai?", "haan, do mahine" is the change itself, not consent.
      if (isConsent(text) || (!st.ai && !isRemoval(text) && !saysSomething(text))) return clarifyConsent(st);
      return applyAndReread(st, text);
    }
    case 'slot':
      return chooseSlot(st, text);
    case 'postMenu': {
      const t = normalise(text);
      if (hasAny(t, ADD_MORE) && !keepsIt(text)) {
        return ask({ ...st, regatherOffers: 1 }, 'regather', [say(st, 'regather')]);
      }
      if (hasAny(t, WITHDRAW) && !keepsIt(text)) return { state: { ...st, phase: 'withdrawing' }, effects: [{ type: 'withdraw' }] };
      return ask(st, 'postMenu', [say(st, 'not_understood')]);
    }
    default:
      return { state: st, effects: [] };
  }
}

function clarifyConsent(s: MachineState): Step {
  const rounds = s.noChangeRounds + 1;
  if (rounds >= 3) return end(s, 'not_sent', 'not_sent');
  return ask({ ...s, noChangeRounds: rounds }, 'readback', [say(s, 'summary_outro')]);
}

function applyAndReread(s: MachineState, text: string): Step {
  // Strip a leading "nahi," so "nahi, do mahine se hai" is read as the correction itself.
  // Likewise "haan lekin," in front of a correction.
  const cleaned = withoutYesLead(text.replace(/^\s*(nahi|nahin|no|नहीं|नही)[\s,.।]+/i, ''));
  const { data, changed } = applyEdit(s.data, cleaned);
  if (isRemoval(cleaned) && !changed) return ask({ ...s, awaitingRemoval: true }, 'edit', [say(s, 'which_omit')]);
  // A model can act on wording the rules do not know, so with AI on any real correction counts.
  const forModel = s.ai && !isRemoval(cleaned) && !isWhole(cleaned, [...NOTHING, ...FINISHED]);
  if (!changed && !forModel) {
    // She is trying to say yes: ask again, and never throw her summary away for it.
    if (isYes(text)) return ask(s, 'readback', readbackEffects(s));
    const rounds = s.noChangeRounds + 1;
    if (rounds >= 3) return end(s, 'not_sent', 'not_sent');
    return ask({ ...s, noChangeRounds: rounds }, 'readback', readbackEffects(s));
  }
  // A correction that worked: unusable replies are counted again from zero. The summary has changed,
  // so one translated for her is no longer hers.
  const next: MachineState = { ...s, awaitingRemoval: false, data: { ...data, patientText: undefined }, noChangeRounds: 0, summaryLang: undefined };
  const asked = askEnglish(next); // her new words, in English
  const r = next.ai && data.ai === undefined ? toReadback(asked.state) : readbackAsk(asked.state);
  return { state: r.state, effects: [...asked.effects, ...r.effects] };
}
