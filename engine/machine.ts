// Dev A: the patient conversation as a pure state machine (v4 section 4).
// The UI feeds events in and carries out the effects (speak, listen, call the server).
// It speaks only pre-written lines from script.json, plus the summary built from her words.
import type { BriefInput, IntakeStatus } from '../shared/types';
import { type Lang, hasAny, isNo, isYes, normalise, wordCount } from './extract';
import { buildInvitation } from './invitation';
import script from './script.json';
import { type IntakeData, applyEdit, buildBrief, coverageOf, derive, emptyIntake, isRemoval } from './summary';

export type Phase =
  | 'idle' // before the first tap, and after the intake ends
  | 'checking' // asked the server whether a brief already exists
  | 'greeting' // "are you alone?"
  | 'waitAlone' // she said she is not alone; waits for a tap
  | 'open' // open question
  | 'invite' // the one invitation
  | 'regather' // "anything more? I can wait"
  | 'think' // she asked for time: silent 2-minute wait
  | 'thinkCheck' // "kuch aur yaad aaya?"
  | 'readback' // summary + consent
  | 'edit' // "kya badalna hai?"
  | 'sending'
  | 'postMenu' // brief already sent: withdraw or add?
  | 'withdrawing';

export type ListenMode = 'normal' | 'think';

export type Effect =
  | { type: 'say'; key: string; text: string; en: string }
  | { type: 'listen'; mode: ListenMode; fresh: boolean }
  | { type: 'stop' } // stop speaking and listening at once, waveform freezes
  | { type: 'fetchStatus' }
  | { type: 'approve'; brief: BriefInput }
  | { type: 'withdraw' }
  | { type: 'ended'; outcome: 'sent' | 'not_sent' | 'discarded' | 'withdrawn' | 'locked' | 'not_alone' };

export type Event =
  | { type: 'tap' }
  | { type: 'utterance'; text: string }
  | { type: 'silence'; seconds: number }
  | { type: 'secondVoice' }
  | { type: 'status'; status: IntakeStatus | null }
  | { type: 'approved'; ok: boolean; conflict?: boolean }
  | { type: 'withdrawn'; ok: boolean; conflict?: boolean };

export interface MachineState {
  phase: Phase;
  paused: boolean;
  lang: Lang;
  appointmentId: string;
  data: IntakeData;
  /** The last question asked, repeated by "dobara" and on resume. */
  lastQuestion: Effect[];
  regatherOffers: number;
  noChangeRounds: number;
  urgentSaid: boolean;
  offeredRepeat: boolean;
}

type Line = Record<Lang | 'en', string>;
const LINES = script.lines as unknown as Record<string, Line>;
const DOCTOR = script.doctor as Line;

export function initialState(lang: Lang, appointmentId: string): MachineState {
  return {
    phase: 'idle',
    paused: false,
    lang,
    appointmentId,
    data: emptyIntake(lang),
    lastQuestion: [],
    regatherOffers: 0,
    noChangeRounds: 0,
    urgentSaid: false,
    offeredRepeat: false,
  };
}

export interface Step {
  state: MachineState;
  effects: Effect[];
}

function say(s: MachineState, key: string): Effect {
  const line = LINES[key];
  const fill = (t: string, l: Lang | 'en') => t.replace('{doctor}', DOCTOR[l]);
  return { type: 'say', key, text: fill(line[s.lang], s.lang), en: fill(line.en, 'en') };
}
const listen = (mode: ListenMode = 'normal', fresh = true): Effect => ({ type: 'listen', mode, fresh });

/** Ask a question: remembered so "dobara" and resume can repeat it. */
function ask(s: MachineState, phase: Phase, effects: Effect[], mode: ListenMode = 'normal'): Step {
  const state = { ...s, phase, paused: false, offeredRepeat: false, lastQuestion: effects };
  return { state, effects: [...effects, listen(mode)] };
}

// ---------- voice commands (v4 4.9) ----------

const CMD_PAUSE = ['ruko', 'ruk jao', 'rukiye', 'stop', 'रुको', 'रुकिए', 'ருகோ', 'நிறுத்து', 'থামো', 'थांबा'];
const CMD_REPEAT = ['dobara', 'dubara', 'phir se boliye', 'phir se bolo', 'fir se', 'repeat', 'दोबारा', 'फिर से बोलिए', 'फिर से', 'மீண்டும்', 'আবার', 'पुन्हा'];
const CMD_QUIT = ['band karo', 'band kar do', 'band kijiye', 'बंद करो', 'बंद कर दो', 'बंद कीजिए', 'நிறுத்துங்கள்', 'বন্ধ করো', 'बंद करा'];
const THINK = ['soch leti', 'soch ke', 'soch kar', 'sochne do', 'ruko zara', 'ruko jara', 'ek minute', 'thoda time', 'time chahiye', 'सोच लेती', 'सोच के', 'रुको ज़रा', 'एक मिनट', 'थोड़ा टाइम', 'யோசிக்கிறேன்', 'ভেবে দেখি', 'विचार करते'];
const DONE = ['bas', 'bas itna', 'itna hi', 'aur kuch nahi', 'kuch nahi', 'nahi', 'nahin', 'no', 'that is all', 'बस', 'इतना ही', 'और कुछ नहीं', 'कुछ नहीं', 'नहीं', 'இல்லை', 'না', 'नाही', 'बस्स'];
const WITHDRAW = ['wapas lo', 'wapas le lo', 'wapas lena', 'wapas', 'mat bhejo', 'hata do', 'cancel', 'वापस लो', 'वापस ले लो', 'वापस', 'मत भेजो', 'हटा दो', 'திரும்பப் பெறு', 'ফিরিয়ে নাও', 'परत घ्या'];
const ADD_MORE = ['kuch aur batana', 'aur batana', 'aur kuch batana', 'add', 'batana hai', 'कुछ और बताना', 'और बताना', 'बताना है', 'இன்னும் சொல்ல', 'আরও বলব', 'अजून सांगायचं'];

function isOnly(text: string, words: string[]): boolean {
  const t = normalise(text);
  return words.some((w) => {
    const p = normalise(w);
    return t === p || t.startsWith(`${p} `) || t.endsWith(` ${p}`);
  });
}

function command(text: string): 'pause' | 'repeat' | 'quit' | null {
  if (wordCount(text) > 4) return null;
  if (isOnly(text, CMD_QUIT)) return 'quit';
  if (isOnly(text, ['ruko zara', 'ruko jara', 'रुको ज़रा'])) return null; // "wait a bit" is a think request
  if (isOnly(text, CMD_PAUSE)) return 'pause';
  if (isOnly(text, CMD_REPEAT)) return 'repeat';
  return null;
}

function isDone(text: string): boolean {
  return wordCount(text) <= 4 && (isOnly(text, DONE) || hasAny(normalise(text), ['bas itna', 'itna hi', 'इतना ही']));
}

// ---------- flow helpers ----------

function addUtterance(s: MachineState, text: string): MachineState {
  return { ...s, data: { ...s.data, utterances: [...s.data.utterances, text] } };
}

function toInvitation(s: MachineState): Step {
  const inv = buildInvitation(coverageOf(s.data), s.lang);
  if (!inv) return toRegather(s);
  return ask(s, 'invite', [{ type: 'say', key: 'invitation', text: inv.text, en: inv.en }]);
}

function toRegather(s: MachineState): Step {
  if (s.regatherOffers >= 2) return toReadback(s);
  const key = s.regatherOffers === 0 ? 'regather' : 'regather_again';
  return ask({ ...s, regatherOffers: s.regatherOffers + 1 }, 'regather', [say(s, key)]);
}

function readbackEffects(s: MachineState): Effect[] {
  const brief = buildBrief(s.data, s.appointmentId);
  return [
    say(s, 'summary_intro'),
    { type: 'say', key: 'summary', text: brief.summary_patient, en: brief.summary_en },
    say(s, 'summary_outro'),
  ];
}

function toReadback(s: MachineState): Step {
  const effects: Effect[] = [];
  let next = s;
  if (!s.urgentSaid && derive(s.data).flags.length) {
    effects.push(say(s, 'urgent'));
    next = { ...s, urgentSaid: true };
  }
  const step = ask(next, 'readback', readbackEffects(next));
  return { state: step.state, effects: [...effects, ...step.effects] };
}

function end(s: MachineState, key: string | null, outcome: Extract<Effect, { type: 'ended' }>['outcome']): Step {
  const fresh = initialState(s.lang, s.appointmentId);
  const effects: Effect[] = [];
  if (key) effects.push(say(s, key));
  effects.push({ type: 'ended', outcome });
  // The transcript is cleared from memory here.
  return { state: { ...fresh, phase: 'idle' }, effects };
}

function send(s: MachineState): Step {
  return { state: { ...s, phase: 'sending' }, effects: [{ type: 'approve', brief: buildBrief(s.data, s.appointmentId) }] };
}

// ---------- the reducer ----------

export function step(s: MachineState, ev: Event): Step {
  // Pausing works the same everywhere.
  if (ev.type === 'secondVoice') {
    if (s.paused || s.phase === 'idle' || s.phase === 'waitAlone' || s.phase === 'checking') return { state: s, effects: [] };
    return { state: { ...s, paused: true }, effects: [{ type: 'stop' }] };
  }

  if (ev.type === 'tap') {
    if (s.paused) {
      return { state: { ...s, paused: false }, effects: [say(s, 'resume'), ...s.lastQuestion, listen()] };
    }
    if (s.phase === 'idle') return { state: { ...s, phase: 'checking' }, effects: [{ type: 'fetchStatus' }] };
    if (s.phase === 'waitAlone') return ask(s, 'open', [say(s, 'open_question')]);
    // Tapping during the conversation pauses it, like "ruko".
    if (s.phase !== 'checking' && s.phase !== 'sending' && s.phase !== 'withdrawing') {
      return { state: { ...s, paused: true }, effects: [{ type: 'stop' }] };
    }
    return { state: s, effects: [] };
  }

  if (s.paused) return { state: s, effects: [] };

  if (ev.type === 'status') {
    if (s.phase !== 'checking') return { state: s, effects: [] };
    const st = ev.status;
    if (st?.status === 'locked' && st.brief) {
      const data = emptyIntake(s.lang, st.brief);
      return ask({ ...s, data }, 'postMenu', [say(s, 'post_menu')]);
    }
    if (st?.status === 'unlocked') return end(s, 'locked_out', 'locked');
    return ask({ ...s, data: emptyIntake(s.lang) }, 'greeting', [say(s, 'greeting')]);
  }

  if (ev.type === 'approved') {
    if (s.phase !== 'sending') return { state: s, effects: [] };
    if (ev.ok) return end(s, 'sent', 'sent');
    if (ev.conflict) return end(s, 'locked_out', 'locked');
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
    if (['idle', 'checking', 'waitAlone', 'sending', 'withdrawing'].includes(s.phase)) return { state: s, effects: [] };
    if (ev.seconds >= 45) return { state: { ...s, paused: true }, effects: [{ type: 'stop' }] };
    if (ev.seconds >= 20) return { state: { ...s, offeredRepeat: true }, effects: [say(s, 'silence_20'), listen('normal', false)] };
    if (ev.seconds >= 8) return { state: s, effects: [say(s, 'silence_8'), listen('normal', false)] };
    return { state: s, effects: [] };
  }

  // ev.type === 'utterance'
  const text = ev.text.trim();
  if (!text) return { state: s, effects: [] };
  if (['idle', 'checking', 'waitAlone', 'sending', 'withdrawing'].includes(s.phase)) return { state: s, effects: [] };

  const cmd = command(text);
  if (cmd === 'quit') return end(s, 'discarded', 'discarded');
  if (cmd === 'pause') return { state: { ...s, paused: true }, effects: [{ type: 'stop' }] };
  if (cmd === 'repeat') return { state: s, effects: [...s.lastQuestion, listen()] };
  if (s.offeredRepeat && isYes(text) && wordCount(text) <= 3) {
    return { state: { ...s, offeredRepeat: false }, effects: [...s.lastQuestion, listen()] };
  }
  const st: MachineState = { ...s, offeredRepeat: false };

  switch (st.phase) {
    case 'greeting': {
      if (isNo(text) && wordCount(text) <= 4) {
        return { state: { ...st, phase: 'waitAlone' }, effects: [say(st, 'not_alone'), { type: 'ended', outcome: 'not_alone' }] };
      }
      // She may start describing the problem straight away.
      if (wordCount(text) >= 5 && !isYes(text)) return toInvitation(addUtterance(st, text));
      return ask(st, 'open', [say(st, 'open_question')]);
    }
    case 'open':
      return toInvitation(addUtterance(st, text));
    case 'invite':
      if (isDone(text)) return toRegather(st);
      return toRegather(addUtterance(st, text));
    case 'regather':
    case 'thinkCheck': {
      if (hasAny(normalise(text), THINK) && wordCount(text) <= 6) {
        return { state: { ...st, phase: 'think', lastQuestion: [say(st, 'think_check')] }, effects: [listen('think')] };
      }
      if (st.phase === 'thinkCheck' && isYes(text) && wordCount(text) <= 3) {
        return ask(st, 'regather', [say(st, 'go_ahead')]);
      }
      if (isDone(text)) return toReadback(st);
      return toRegather(addUtterance(st, text));
    }
    case 'think':
      // She started speaking during the wait: that is her addition.
      if (isDone(text)) return toReadback(st);
      return toRegather(addUtterance(st, text));
    case 'readback': {
      if (isRemoval(text) && !['mat bhejo', 'मत भेजो'].map(normalise).includes(normalise(text))) return applyAndReread(st, text);
      if (isYes(text) && !isRemoval(text)) return send(st);
      if (isNo(text) && wordCount(text) <= 3) return ask(st, 'edit', [say(st, 'what_change')]);
      if (isNo(text) || isRemoval(text) || wordCount(text) >= 3) return applyAndReread(st, text);
      return ask(st, 'readback', readbackEffects(st));
    }
    case 'edit': {
      if (isYes(text) && wordCount(text) <= 3) return send(st);
      return applyAndReread(st, text);
    }
    case 'postMenu': {
      const t = normalise(text);
      if (hasAny(t, ADD_MORE)) {
        const inv = buildInvitation(st.data.prior?.coverage ?? [], st.lang);
        const next = { ...st, regatherOffers: 0 };
        if (!inv) return toRegather(next);
        return ask(next, 'invite', [{ type: 'say', key: 'invitation', text: inv.text, en: inv.en }]);
      }
      if (hasAny(t, WITHDRAW)) return { state: { ...st, phase: 'withdrawing' }, effects: [{ type: 'withdraw' }] };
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
  if (!changed) {
    const rounds = s.noChangeRounds + 1;
    if (rounds >= 3) return end(s, 'not_sent', 'not_sent');
    return ask({ ...s, noChangeRounds: rounds }, 'readback', readbackEffects(s));
  }
  const next = { ...s, data };
  return ask(next, 'readback', readbackEffects(next));
}
