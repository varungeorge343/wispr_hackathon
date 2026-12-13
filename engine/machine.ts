// Dev A: the patient conversation as a pure state machine (v4 section 4).
// The UI feeds events in and carries out the effects (speak, listen, call the server).
// It speaks only pre-written lines from script.json, plus the summary built from her words.
import { BOOKING_SLOTS } from '../shared/seed';
import type { AiResult, BriefInput, IntakeStatus } from '../shared/types';
import { type Group, type Lang, hasAny, hasNegation, isConsent, isNo, isYes, normalise, wordCount } from './extract';
import { detectLanguage } from './detectLang';
import { buildFollowUp } from './invitation';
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
  | 'sending'
  | 'postMenu' // brief already sent: withdraw or add?
  | 'withdrawing';

export type ListenMode = 'normal' | 'think';

export type Effect =
  | { type: 'say'; key: string; text: string; en: string; interruptible: boolean }
  | { type: 'listen'; mode: ListenMode; fresh: boolean; quietAfter?: number } // quietAfter replaces the 8/20/45 s timers
  | { type: 'stop' } // stop speaking and listening at once, waveform freezes
  | { type: 'fetchStatus' }
  | { type: 'enrich'; utterances: string[]; lang: Lang; known: string[] }
  | { type: 'book'; slot: string }
  | { type: 'approve'; brief: BriefInput }
  | { type: 'add'; brief: BriefInput } // only what she added: the server merges it into what was sent
  | { type: 'withdraw' }
  | { type: 'ended'; outcome: 'sent' | 'not_sent' | 'discarded' | 'withdrawn' | 'locked' | 'not_alone' };

export type Event =
  | { type: 'tap' }
  | { type: 'utterance'; text: string; interrupted?: boolean; lang?: Lang } // interrupted: she spoke over the app; lang: as the speech service heard it
  | { type: 'silence'; seconds: number }
  | { type: 'secondVoice' }
  | { type: 'status'; status: IntakeStatus | null }
  | { type: 'booked'; ok: boolean }
  | { type: 'approved'; ok: boolean; conflict?: boolean; closed?: boolean } // closed: the appointment is over
  | { type: 'withdrawn'; ok: boolean; conflict?: boolean }
  | { type: 'enriched'; result: AiResult | null };

export interface MachineState {
  phase: Phase;
  paused: boolean;
  lang: Lang;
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
const LINES = script.lines as unknown as Record<string, Line>;
const DOCTOR = script.doctor as Line;

export function initialState(lang: Lang, appointmentId: string, ai = false): MachineState {
  return {
    phase: 'idle',
    paused: false,
    lang,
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
const MUST_FINISH = new Set(['greeting', 'not_alone', 'urgent', 'summary_outro', 'sent', 'not_sent', 'discarded', 'withdrawn', 'locked_out', 'closed', 'kept', 'booked_0', 'booked_1', 'no_slot']);

function line(key: string, text: string, en: string): Effect {
  return { type: 'say', key, text, en, interruptible: !MUST_FINISH.has(key) };
}

function say(s: MachineState, key: string): Effect {
  const entry = LINES[key];
  const fill = (t: string, l: Lang | 'en') => t.replace('{doctor}', DOCTOR[l]);
  return line(key, fill(entry[s.lang], s.lang), fill(entry.en, 'en'));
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

const CMD_PAUSE = ['ruko', 'ruk jao', 'rukiye', 'stop', 'रुको', 'रुकिए', 'ருகோ', 'நிறுத்து', 'থামো', 'थांबा'];
const CMD_REPEAT = ['dobara', 'dubara', 'phir se boliye', 'phir se bolo', 'fir se', 'repeat', 'दोबारा', 'फिर से बोलिए', 'फिर से', 'மீண்டும்', 'আবার', 'पुन्हा'];
const CMD_QUIT = ['band karo', 'band kar do', 'band kijiye', 'बंद करो', 'बंद कर दो', 'बंद कीजिए', 'நிறுத்துங்கள்', 'বন্ধ করো', 'बंद करा'];
const THINK = ['soch leti', 'soch ke', 'soch kar', 'sochne do', 'ruko zara', 'ruko jara', 'ek minute', 'thoda time', 'time chahiye', 'सोच लेती', 'सोच के', 'रुको ज़रा', 'एक मिनट', 'थोड़ा टाइम', 'யோசிக்கிறேன்', 'ভেবে দেখি', 'विचार करते'];
// These must be the whole utterance: "bukhar nahi" is an answer, not "I am done".
const FINISHED = ['bas', 'bas itna', 'itna hi', 'bas itna hi', 'bas itna hi tha', 'that is all', 'aur kuch nahi', 'बस', 'बस इतना', 'इतना ही', 'बस इतना ही', 'बस इतना ही था', 'और कुछ नहीं', 'बस्स', 'bas itna hi hai', 'बस इतना ही है', 'इतना ही है'];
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

/** "bas", "nahi, bas itna hi hai", "that's all": she has finished. */
function isDone(text: string): boolean {
  const rest = text.replace(/^\s*(nahi|nahin|no|नहीं|नही)[\s,.।]+/i, '');
  const t = normalise(rest);
  return isWhole(rest, FINISHED) || (wordCount(rest) <= 7 && DONE_IN_ENGLISH.some((p) => t.startsWith(normalise(p))));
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
  'अकेली नहीं', 'अकेले नहीं', 'अभी नहीं', 'साथ में है', 'साथ में हैं', 'साथ में बैठे', 'पास में बैठे', 'बैठे हैं', 'बैठी हैं', 'not alone'];

/** "wapas nahi lena", "cancel mat karo": she is telling us to keep it. */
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
  const utterances = s.heard ? [...before.slice(0, -1), `${before[before.length - 1]}, ${text}`] : [...before, text];
  const lastQuestion = phase === 'open' ? [say(s, 'anything_else')] : s.lastQuestion;
  const answers = phase === 'invite' && !s.heard && s.askingItems.length
    ? [...(s.data.answers ?? []), { index: before.length, itemIds: s.askingItems }]
    : s.data.answers;
  return {
    state: { ...s, phase, heard: true, lastQuestion, data: { ...s.data, utterances, answers } },
    effects: [listen('normal', true, QUIET_AFTER)],
  };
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

function toFollowUp(s: MachineState): Step {
  const next = buildFollowUp(coverageOf(s.data), s.lang, s.askedGroups);
  if (!next) return toRegather(s);
  return ask({ ...s, askedGroups: [...s.askedGroups, next.group], askingItems: next.itemIds }, 'invite', [line('followup', next.text, next.en)]);
}

function toRegather(s: MachineState): Step {
  if (s.regatherOffers >= 1) return toReadback(s);
  return ask({ ...s, regatherOffers: 1 }, 'regather', [say(s, 'regather')]);
}

function readbackEffects(s: MachineState): Effect[] {
  const brief = buildBrief(s.data, s.appointmentId);
  return [
    say(s, 'summary_intro'),
    line('summary', brief.summary_patient, brief.summary_en),
    say(s, 'summary_outro'),
  ];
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
      effects: [...effects, { type: 'enrich', utterances: next.data.utterances, lang: next.lang, known }],
    };
  }
  const step = ask(next, 'readback', readbackEffects(next));
  return { state: step.state, effects: [...effects, ...step.effects] };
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
  const [first, second] = hasNegation(text) ? [false, false] : SLOT_WORDS.map((words) => hasAny(t, words));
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
  // Pausing works the same everywhere.
  if (ev.type === 'secondVoice') {
    if (s.paused || s.phase === 'idle' || s.phase === 'waitAlone' || s.phase === 'checking' || s.phase === 'booking' || s.phase === 'summarising') return { state: s, effects: [] };
    return { state: { ...s, paused: true }, effects: [{ type: 'stop' }] };
  }

  if (ev.type === 'tap') {
    if (s.paused) {
      return repeat({ ...s, paused: false }, [say(s, 'resume')]);
    }
    if (s.phase === 'idle') return { state: { ...s, phase: 'checking' }, effects: [{ type: 'fetchStatus' }] };
    if (s.phase === 'waitAlone') return ask(s, 'open', [say(s, 'open_question')]);
    // Tapping during the conversation pauses it, like "ruko".
    if (s.phase !== 'checking' && s.phase !== 'booking' && s.phase !== 'sending' && s.phase !== 'withdrawing' && s.phase !== 'summarising') {
      return { state: { ...s, paused: true }, effects: [{ type: 'stop' }] };
    }
    return { state: s, effects: [] };
  }

  if (s.paused) return { state: s, effects: [] };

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
    const urgent = derive(s.data).flags.length ? [say(s, 'urgent')] : [];
    return { state: sent.state, effects: [say(s, `booked_${s.slot}`), ...urgent, ...sent.effects] };
  }

  if (ev.type === 'approved') {
    if (s.phase !== 'sending') return { state: s, effects: [] };
    if (ev.ok) return end(s, 'sent', 'sent');
    if (ev.conflict) return end(s, ev.closed ? 'closed' : 'locked_out', 'locked');
    return ask({ ...s, phase: 'readback' }, 'readback', [say(s, 'send_failed')]);
  }

  if (ev.type === 'withdrawn') {
    if (s.phase !== 'withdrawing') return { state: s, effects: [] };
    if (ev.ok) return end(s, 'withdrawn', 'withdrawn');
    return end(s, 'locked_out', 'locked');
  }

  if (ev.type === 'silence') {
    if (s.phase === 'think') {
      if (ev.seconds >= 120) return ask(s, 'thinkCheck', [say(s, 'think_check')]);
      return { state: s, effects: [] };
    }
    if (['idle', 'checking', 'waitAlone', 'booking', 'sending', 'withdrawing', 'summarising'].includes(s.phase)) return { state: s, effects: [] };
    if (s.heard) return advance(s);
    if (ev.seconds >= 45) return { state: { ...s, paused: true }, effects: [{ type: 'stop' }] };
    if (ev.seconds >= 20) return { state: { ...s, offeredRepeat: true }, effects: [say(s, 'silence_20'), listen('normal', false)] };
    if (ev.seconds >= 8) return { state: s, effects: [say(s, 'silence_8'), listen('normal', false)] };
    return { state: s, effects: [] };
  }

  // ev.type === 'utterance'
  const text = ev.text.trim();
  if (!text) return { state: s, effects: [] };
  if (['idle', 'checking', 'waitAlone', 'booking', 'sending', 'withdrawing', 'summarising'].includes(s.phase)) return { state: s, effects: [] };

  const cmd = command(text);
  if (cmd === 'quit') return end(s, s.adding ? 'kept' : 'discarded', 'discarded'); // what was sent earlier stays sent
  if (cmd === 'pause') return { state: { ...s, paused: true }, effects: [{ type: 'stop' }] };
  if (cmd === 'repeat') return repeat(s);
  if (s.offeredRepeat && isYes(text) && wordCount(text) <= 3) {
    return repeat({ ...s, offeredRepeat: false });
  }
  // Reply in the language she speaks: the starting one is only a guess from her location.
  // A speech service's own judgement counts when the reply is long enough to judge by.
  const heard = ev.lang && wordCount(text) >= 3 ? ev.lang : detectLanguage(text, s.lang);
  const lang = ['greeting', 'open'].includes(s.phase) ? heard : s.lang;
  const st: MachineState = { ...s, offeredRepeat: false, lang, data: { ...s.data, lang } };

  // A "haan" spoken over the summary is not consent: she has not heard the question yet.
  if (ev.interrupted && (st.phase === 'readback' || st.phase === 'edit') && isYes(text) && !isRemoval(text)) {
    return { state: { ...st, phase: 'readback' }, effects: [say(st, 'summary_outro'), listen()] };
  }

  switch (st.phase) {
    case 'greeting': {
      if ((isNo(text) && wordCount(text) <= 4) || (wordCount(text) <= 10 && hasAny(normalise(text), NOT_ALONE))) {
        return { state: { ...st, phase: 'waitAlone' }, effects: [say(st, 'not_alone'), { type: 'ended', outcome: 'not_alone' }] };
      }
      // She may start describing the problem straight away.
      if (wordCount(text) >= 5 && !isYes(text)) return collect(st, 'open', text);
      return ask(st, 'open', [say(st, 'open_question')]);
    }
    case 'open':
      if (isDone(text) || isWhole(text, NOTHING)) {
        return st.data.utterances.length ? toFollowUp(st) : { state: st, effects: [listen()] };
      }
      return collect(st, 'open', text);
    case 'invite':
      // "bas" ends the follow-ups; "nahi" only skips this one.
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
      if (isDone(text) || isWhole(text, NOTHING)) return toReadback(st);
      return collect(st, st.phase, text);
    }
    case 'think':
      // She started speaking during the wait: that is her addition.
      if (isDone(text) || isWhole(text, NOTHING)) return toReadback(st);
      return collect(st, 'regather', text);
    case 'readback': {
      if (isRemoval(text) && !['mat bhejo', 'मत भेजो'].map(normalise).includes(normalise(text))) return applyAndReread(st, text);
      if (isConsent(text) && !isRemoval(text)) return send(st);
      if (isNo(text) && wordCount(text) <= 3) return ask(st, 'edit', [say(st, 'what_change')]);
      if (isNo(text) || isRemoval(text) || wordCount(text) >= 3) return applyAndReread(st, text);
      return ask(st, 'readback', readbackEffects(st));
    }
    case 'edit': {
      if (isConsent(text)) return send(st);
      return applyAndReread(st, text);
    }
    case 'slot':
      return chooseSlot(st, text);
    case 'postMenu': {
      const t = normalise(text);
      if (hasAny(t, ADD_MORE)) {
        return ask({ ...st, regatherOffers: 1 }, 'regather', [say(st, 'regather')]);
      }
      if (hasAny(t, WITHDRAW) && !keepsIt(text)) return { state: { ...st, phase: 'withdrawing' }, effects: [{ type: 'withdraw' }] };
      return ask(st, 'postMenu', [say(st, 'not_understood')]);
    }
    default:
      return { state: st, effects: [] };
  }
}

function applyAndReread(s: MachineState, text: string): Step {
  // Strip a leading "nahi," so "nahi, do mahine se hai" is read as the correction itself.
  const cleaned = text.replace(/^\s*(nahi|nahin|no|नहीं|नही)[\s,.।]+/i, '');
  const { data, changed } = applyEdit(s.data, cleaned);
  // A model can act on wording the rules do not know, so with AI on any real correction counts.
  const forModel = s.ai && !isRemoval(cleaned) && !isWhole(cleaned, [...NOTHING, ...FINISHED]);
  if (!changed && !forModel) {
    // She is trying to say yes: ask again, and never throw her summary away for it.
    if (isYes(text)) return ask(s, 'readback', readbackEffects(s));
    const rounds = s.noChangeRounds + 1;
    if (rounds >= 3) return end(s, 'not_sent', 'not_sent');
    return ask({ ...s, noChangeRounds: rounds }, 'readback', readbackEffects(s));
  }
  const next = { ...s, data };
  if (next.ai && data.ai === undefined) return toReadback(next);
  return ask(next, 'readback', readbackEffects(next));
}
