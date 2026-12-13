// Dev A: one phone call. It runs the same conversation machine as the web app and carries out its
// effects over the call: speak, listen, call the store. Nothing said, heard or dialled is ever logged.
import type { Lang } from '../../engine/extract';
import { type Effect, type Event, type MachineState, type Phase, canPauseHelper, initialState, step } from '../../engine/machine';
import type { AiResult } from '../../shared/types';
import type { createIntent } from '../intent';
import type { createTranslator } from '../lines';
import { aiCapabilities, type createExtractor, type createSpeech } from '../routes/ai';
import type { Store } from '../store';
import type { createUnderstand } from '../understand';
import { BYTES_PER_MS, RATE, Turn, chunks, stripWav, wav } from './audio';
import { type Choice, type LineKey, appointmentText, keyWord, medicineTexts, menuChoice, patientFor, phoneLine } from './menu';

export interface Socket {
  send(data: string): void;
  close(): void;
}

export interface CallDeps {
  store: Store;
  speech: ReturnType<typeof createSpeech>;
  extract: ReturnType<typeof createExtractor>;
  // The model's other steps. Without them, or when they fail, the rules carry on alone.
  understand?: ReturnType<typeof createUnderstand>;
  translate?: ReturnType<typeof createTranslator>;
  classify?: ReturnType<typeof createIntent>;
  env: Record<string, string | undefined>;
  /** Audio of fixed lines, shared between calls. Never holds anything about her. */
  cache: Map<string, Buffer>;
  /** Intakes whose call dropped, by appointment. Her health answers: memory only, and only for a while. */
  held: Map<string, Held>;
}

/** A cut intake waits this long for her to call back. */
const HELD_MS = 10 * 60_000;
type Understood = Extract<Event, { type: 'understood' }>['result'];

/** Parts of an intake there is nothing to pick up from. */
const NOT_HELD = new Set<Phase>(['idle', 'greeting', 'checking', 'waitAlone', 'postMenu', 'booking', 'sending', 'withdrawing']);

/** A step the machine waits on the model for. Asked again if the call dropped while it was out. */
type Waiting = Extract<Effect, { type: 'enrich' | 'understand' | 'classify' }>;

export interface Held {
  machine: MachineState;
  /** What the model had not yet answered when the call dropped. */
  enrich?: Waiting;
  until: number;
  resets: number;
  timer: ReturnType<typeof setTimeout>;
}

interface Say {
  type: 'line';
  text: string;
  lang: Lang;
  interruptible: boolean;
  fixed: boolean;
  /** A hint, a reminder or a menu line: answering over it is not talking over a question. */
  afterQuestion?: boolean;
}
type Task = Say | Exclude<Effect, { type: 'say' }> | { type: 'hangup' };

/** Questions after which the words to say are spelled out. */
const HINTS: Record<string, LineKey> = {
  summary_outro: 'hint_consent',
  offer_slots: 'hint_slot',
  slot_again: 'hint_slot',
  post_menu: 'hint_post',
};

/** The machine's own reminders while it waits for her answer. */
const REMINDERS = new Set(['silence_8', 'silence_20']);

/** The speech service takes this much text at once. */
const MOST_CHARS = 1500;
const MARK_GRACE_MS = 1000;
const MENU_REPEAT_S = 10;
const MENU_GIVE_UP_S = 25;
const PAUSED_GIVE_UP_S = 180;

function pieces(text: string): string[] {
  const out: string[] = [];
  for (const sentence of text.split(/(?<=[.।?!])\s+/)) {
    const last = out[out.length - 1];
    if (last !== undefined && last.length + sentence.length < MOST_CHARS) out[out.length - 1] = `${last} ${sentence}`;
    else for (let at = 0; at < sentence.length; at += MOST_CHARS) out.push(sentence.slice(at, at + MOST_CHARS));
  }
  return out;
}

export function createCall(socket: Socket, deps: CallDeps) {
  const { store, speech, extract, env } = deps;
  const unavailable = async () => ({ code: 503, body: {} as object });
  const understand = deps.understand ?? unavailable;
  const translate = deps.translate ?? unavailable;
  const classify = deps.classify ?? unavailable;
  /** Her words on their way into English. The model reads them once they are in. */
  const englishPending = new Set<Promise<void>>();
  let streamSid = '';
  let patient = '';
  let lang: Lang = 'hi';
  let stage: 'starting' | 'menu' | 'intake' = 'starting';
  let machine: MachineState | undefined;
  let closed = false;
  let privacyGeneration = 0;

  let queue: Task[] = [];
  let running = false;
  let current: (Say & { done: () => void; cut: boolean }) | undefined;
  let markName = '';
  let marks = 0;

  const turn = new Turn();
  let listening = false;
  /** She spoke over a line: kept until words come out of it, so a "haan" after a cut summary is not consent. */
  let barged = false;
  let pending = 0; // turns still being written out
  let failures = 0;
  let inbox: Promise<void> = Promise.resolve();
  let silence = { on: false, think: false, quietAfter: undefined as number | undefined, sec: 0, fired: new Set<number>() };
  let idle = 0;

  let enrich: Waiting | undefined; // asked for and not yet answered
  let resumed: Held | undefined; // picked up from a cut call, and not yet woken by a key

  const send = (msg: object) => {
    if (!closed) socket.send(JSON.stringify({ stream_sid: streamSid, ...msg }));
  };

  function close() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    finishSaving();
    hold();
    queue = [];
    current?.done();
    turn.reset(); // her audio is dropped with the call
  }

  /** She has already agreed to what is still waiting behind a spoken line: a dropped call must not lose it. */
  function finishSaving() {
    for (const task of queue) {
      if (task.type === 'approve') store.approve(task.brief);
      else if (task.type === 'add') store.add(task.brief);
      else if (task.type === 'withdraw') store.withdraw({ appointment_id: patient });
      else continue;
      if (machine) machine = { ...machine, phase: 'idle' }; // done with: nothing to pick up
    }
  }

  /** Keeps an unfinished intake for a while, so calling back does not mean telling it all again. */
  function hold() {
    if (stage !== 'intake' || !machine || NOT_HELD.has(machine.phase)) return;
    // Calling back without pressing a key does not earn more time.
    const until = resumed?.until ?? Date.now() + HELD_MS;
    const left = until - Date.now();
    if (left <= 0) return;
    const id = patient;
    clearTimeout(deps.held.get(id)?.timer);
    const expire = setTimeout(() => deps.held.delete(id), left);
    expire.unref?.();
    deps.held.set(id, { machine, enrich: ['summarising', 'reading', 'understanding'].includes(machine.phase) ? enrich : undefined, until, resets: store.resets(), timer: expire });
  }

  /**
   * Picks up a cut intake. It starts paused: nothing of hers is said, and nothing is heard, until a key
   * is pressed, as someone else may have her phone.
   */
  function resume(): boolean {
    const found = deps.held.get(patient);
    if (!found) return false;
    deps.held.delete(patient);
    clearTimeout(found.timer);
    if (found.resets !== store.resets() || found.until <= Date.now()) return false;
    resumed = found;
    machine = { ...found.machine, paused: true };
    lang = machine.lang;
    stage = 'intake';
    push(own('cut_off'));
    return true;
  }

  /** The first key of a resumed call. */
  function wake() {
    const from = resumed;
    resumed = undefined;
    if (!from?.enrich || !machine) return dispatch({ type: 'tap' });
    // The model's answer was lost with the call: ask again.
    machine = { ...machine, paused: false };
    enrich = from.enrich;
    push(from.enrich);
  }

  function hangUp() {
    close();
    socket.close();
  }

  // ---------- speaking ----------

  const own = (key: LineKey, interruptible = true, fixed = true): Say => ({ type: 'line', text: phoneLine(key, lang), lang, interruptible, fixed });
  /** The menu question: she is listened to from its first word. */
  const menu = (): Say => ({ ...own('menu'), afterQuestion: true });

  async function audioFor(text: string, l: Lang, fixed: boolean): Promise<Buffer | null> {
    const id = `${l}:${text}`;
    const kept = fixed ? deps.cache.get(id) : undefined;
    if (kept) return kept;
    const parts: Buffer[] = [];
    for (const piece of pieces(text)) {
      const r = await speech.speak({ text: piece, lang: l }, env, undefined, { codec: 'linear16', rate: RATE });
      if (!r.audio) return null;
      parts.push(stripWav(r.audio));
    }
    const pcm = Buffer.concat(parts);
    if (fixed) deps.cache.set(id, pcm);
    return pcm;
  }

  async function speak(line: Say) {
    silence.on = false;
    // She may answer straight over us. Not through a line that must be heard in full, and not while only a
    // key may wake the call (paused, not alone, called back): someone else may be holding the phone.
    const deaf = Boolean(resumed || machine?.paused || machine?.phase === 'waitAlone');
    listening = !deaf && (line.interruptible || Boolean(line.afterQuestion));
    if (!listening) turn.reset();
    let done = () => {};
    const finished = new Promise<void>((resolve) => (done = resolve));
    const me = { ...line, done, cut: false };
    current = me;
    const pcm = await audioFor(line.text, line.lang, line.fixed);
    if (!pcm) {
      current = undefined;
      return hangUp(); // without a voice there is no call
    }
    if (!me.cut && !closed) {
      markName = `l${++marks}`;
      for (const chunk of chunks(pcm)) send({ event: 'media', media: { payload: chunk.toString('base64') } });
      send({ event: 'mark', mark: { name: markName } });
      // A mark can be lost, so the line's own length is the latest it can end.
      const latest = setTimeout(done, pcm.length / BYTES_PER_MS + MARK_GRACE_MS);
      await finished;
      clearTimeout(latest);
    }
    if (current === me) current = undefined;
  }

  /** A key or her voice over a line: stop it and drop the lines still waiting to be said. */
  function cut() {
    if (!current) return;
    current.cut = true;
    current.done();
    queue = queue.filter((t) => t.type !== 'line');
    send({ event: 'clear' });
  }

  // ---------- the effect runner ----------

  function push(...tasks: Task[]) {
    queue.push(...tasks);
    void run();
  }

  async function run() {
    if (running) return;
    running = true;
    try {
      while (queue.length && !closed) await perform(queue.shift()!);
    } catch (e) {
      console.error(`Phone call failed: ${e instanceof Error ? e.name : 'unknown error'}`); // the kind only
      hangUp();
    } finally {
      running = false;
    }
  }

  /** Her words and keys reach the machine in the order she produced them. */
  function inTurn(job: () => void | Promise<void>) {
    inbox = inbox.then(job).catch((e) => {
      console.error(`Phone call failed: ${e instanceof Error ? e.name : 'unknown error'}`);
      hangUp();
    });
  }

  function dispatch(ev: Event) {
    if (!machine || closed || stage !== 'intake') return;
    const r = step(machine, ev);
    machine = r.state;
    if (r.effects.some((e) => e.type === 'stop')) {
      privacyGeneration++;
      // Pause: stop talking and listening until she presses a key.
      cut();
      queue = [];
      listening = false;
      silence.on = false;
      idle = 0;
      // The web app shows that it paused; on a call she has to be told. Only a key wakes it: nothing from
      // a paused turn is heard or sent, as someone else may be talking.
      turn.reset();
      if (!canPauseHelper(machine.phase) && machine.phase !== 'waitAlone') push(own('paused'));
      return;
    }
    const tasks: Task[] = [];
    for (const e of r.effects) {
      if (e.type !== 'say') {
        tasks.push(e);
        continue;
      }
      // The web line for "not alone" names the on-screen button.
      const text = e.key === 'not_alone' ? phoneLine('not_alone', machine.lang) : e.text;
      const fixed = e.key !== 'summary' && e.key !== 'followup';
      tasks.push({ type: 'line', text, lang: machine.lang, interruptible: e.interruptible, fixed, afterQuestion: REMINDERS.has(e.key) });
      const hint = HINTS[e.key];
      if (hint) tasks.push({ type: 'line', text: phoneLine(hint, machine.lang), lang: machine.lang, interruptible: true, fixed: true, afterQuestion: true });
    }
    push(...tasks);
  }

  async function perform(t: Task) {
    const generation = privacyGeneration;
    const active = () => !closed && generation === privacyGeneration;
    switch (t.type) {
      case 'line':
        await speak(t);
        break;
      case 'listen':
        listening = true;
        if (t.fresh) silence = { on: true, think: t.mode === 'think', quietAfter: t.quietAfter, sec: 0, fired: new Set() };
        else silence.on = true;
        break;
      case 'fetchStatus':
        dispatch({ type: 'status', status: store.status(patient).body });
        break;
      case 'enrich': {
        enrich = t;
        listening = false;
        silence.on = false;
        await Promise.all(englishPending);
        if (!active()) break;
        const english = t.utterances.map((_, i) => machine?.data.english?.[i] || null);
        const r = await extract({ utterances: t.utterances, english, lang: t.lang, known: t.known }, env);
        if (active()) dispatch({ type: 'enriched', result: r.code === 200 ? (r.body as { result: AiResult }).result : null });
        break;
      }
      case 'toEnglish': {
        // In the background: she is not kept waiting for it.
        const job: Promise<void> = translate({ lang: t.lang, direction: 'to_en', items: [{ key: 'said', text: t.text }] }, env).then((r) => {
          englishPending.delete(job);
          const text = r.code === 200 ? ((r.body as { lines: Record<string, string> }).lines.said ?? null) : null;
          if (active()) dispatch({ type: 'english', index: t.index, source: t.text, text });
        });
        englishPending.add(job);
        break;
      }
      case 'understand': {
        enrich = t;
        listening = false;
        silence.on = false;
        const [r] = await Promise.all([understand({ utterances: t.utterances, lang: t.lang }, env), ...englishPending]);
        if (active()) dispatch({ type: 'understood', result: r.code === 200 ? ((r.body as { result: Understood }).result ?? null) : null });
        break;
      }
      case 'classify': {
        enrich = t;
        listening = false;
        silence.on = false;
        const r = await classify({ text: t.text, kind: t.kind, lang: t.lang }, env);
        if (active()) dispatch({ type: 'classified', intent: r.code === 200 ? ((r.body as { intent?: string }).intent ?? null) : null });
        break;
      }
      case 'translate': {
        for (const items of [t.items, ...Array.from({ length: Math.ceil(t.rest.length / 32) }, (_, i) => t.rest.slice(i * 32, (i + 1) * 32))]) {
          if (!active()) break;
          if (!items.length) continue;
          const r = await translate({ lang: t.lang, items, fixed: t.fixed }, env);
          const body = r.code === 200 ? (r.body as { lines: Record<string, string>; failed?: string[] }) : null;
          if (active()) dispatch({ type: 'lines', lang: t.lang, lines: body?.lines ?? {}, failed: body ? (body.failed ?? []) : items.map((i) => i.key) });
        }
        break;
      }
      case 'book': {
        const r = store.book({ appointment_id: patient, slot_start: t.slot });
        // She may already have one; a time that has passed is not a booking.
        dispatch({ type: 'booked', ok: r.code === 200 || (r.code === 409 && errorOf(r.body) === 'already booked') });
        break;
      }
      case 'approve':
      case 'add': {
        const r = t.type === 'add' ? store.add(t.brief) : store.approve(t.brief);
        const conflict = r.code === 409;
        dispatch({ type: 'approved', ok: r.code === 200, conflict, reason: conflict ? (errorOf(r.body) === 'already unlocked' ? 'locked' : 'closed') : undefined });
        break;
      }
      case 'withdraw': {
        const r = store.withdraw({ appointment_id: patient });
        dispatch({ type: 'withdrawn', ok: r.code === 200, conflict: r.code === 409 });
        break;
      }
      case 'ended':
        // "not alone" waits for a key; every other ending goes back to the menu.
        listening = false;
        silence.on = false;
        idle = 0;
        if (t.outcome !== 'not_alone') toMenu();
        break;
      case 'stop':
        break;
      case 'hangup':
        hangUp();
        break;
    }
  }

  // ---------- the menu ----------

  function toMenu() {
    lang = machine?.lang ?? lang; // she may have answered in another language
    stage = 'menu';
    machine = undefined;
    listening = false;
    idle = 0;
    turn.reset();
    push(menu());
  }

  const MENU_KEYS: Record<string, Choice> = { '1': 'tell', '2': 'time', '3': 'medicines', '9': 'repeat' };

  function choose(choice: Choice | null) {
    idle = 0;
    if (choice === 'repeat') return toMenu();
    if (choice === 'bye') {
      stage = 'starting'; // nothing more is taken from her
      listening = false;
      return push(own('goodbye', false), { type: 'hangup' });
    }
    if (choice === 'tell') {
      stage = 'intake';
      machine = initialState(lang, patient, aiCapabilities(env).mode === 'ai');
      return dispatch({ type: 'tap' });
    }
    if (!choice) return;
    turn.reset();
    const view = store.careView(patient);
    const care = 'error' in view.body ? undefined : view.body;
    const lines: Say[] = [];
    if (choice === 'time') {
      const text = care && appointmentText(care, lang);
      lines.push(text ? { type: 'line', text, lang, interruptible: true, fixed: false } : own('no_appointment'));
    } else {
      const texts = care ? medicineTexts(care, lang) : [];
      if (!texts.length) lines.push(own('no_medicines'));
      else lines.push(own('medicines_intro'), ...texts.map((text): Say => ({ type: 'line', text, lang, interruptible: true, fixed: false })));
    }
    push(...lines, menu());
  }

  // ---------- what arrives ----------

  function key(digit: string) {
    idle = 0;
    if (stage === 'starting') return;
    if (machine && !machine.paused && digit === '0' && canPauseHelper(machine.phase)) return dispatch({ type: 'tap' });
    if (current && !current.interruptible) return; // privacy, consent and closing lines are heard in full
    const over = Boolean(current) && !current!.afterQuestion;
    cut();
    barged = false;
    if (stage === 'menu') return choose(MENU_KEYS[digit] ?? null);
    // What she said just before the key goes first.
    const said = turn.take();
    if (said) hear(said);
    inTurn(() => {
      if (!machine || closed || stage !== 'intake') return;
      silence.sec = 0;
      if (resumed) return wake();
      if (machine.paused || machine.phase === 'waitAlone') return dispatch({ type: 'tap' });
      const text = keyWord(digit, machine.phase, machine.lang);
      if (text) dispatch({ type: 'utterance', text, interrupted: over });
    });
  }

  function hear(said: Buffer) {
    pending++;
    const generation = privacyGeneration;
    const asked = stage;
    const l = machine?.lang ?? lang;
    const over = barged;
    const written = speech.transcribe(wav(said), 'audio/wav', l, env);
    inTurn(async () => {
      const r = await written;
      pending--;
      if (closed || asked !== stage || generation !== privacyGeneration || machine?.paused) return; // a key or an ending got there first
      const body = r.body as { text?: string };
      const text = r.code === 200 ? (body.text ?? '') : '';
      if (text) {
        failures = 0;
        silence.sec = 0;
        barged = false;
        if (stage === 'menu') {
          const choice = menuChoice(text);
          // Not while the menu is still being said, or its own echo would repeat it for ever.
          if (!choice) return current ? undefined : push(menu());
          cut();
          choose(choice);
        } else dispatch({ type: 'utterance', text, interrupted: over });
      } else if (r.code !== 200 && r.code !== 422) {
        failures++;
        push(own('sorry'), ...(failures >= 3 ? ([{ type: 'hangup' }] as Task[]) : [{ type: 'listen', mode: 'normal', fresh: true } as Task]));
      }
    });
  }

  function media(payload: string) {
    if (!listening) return;
    const { voice, done } = turn.push(Buffer.from(payload, 'base64'));
    if (voice) {
      silence.sec = 0;
      silence.fired.clear();
    }
    // She has started to answer: stop at once rather than finish the line.
    if (current?.interruptible && !current.cut && turn.speaking) {
      if (!current.afterQuestion) barged = true;
      cut();
    }
    if (done) hear(done);
  }

  // Once a second: the silence marks of the intake, and giving up on a call nobody is on.
  const timer = setInterval(() => {
    if (current || running) return;
    if (stage === 'menu') {
      if (pending) return;
      idle++;
      if (idle === MENU_REPEAT_S) push(menu());
      else if (idle >= MENU_GIVE_UP_S) push(own('goodbye', false), { type: 'hangup' });
      return;
    }
    if (!machine) return;
    if (machine.paused || machine.phase === 'waitAlone') {
      if (++idle >= PAUSED_GIVE_UP_S) push(own('goodbye', false), { type: 'hangup' });
      return;
    }
    if (!silence.on || pending) return;
    silence.sec++;
    const due = silence.quietAfter ? [silence.quietAfter] : silence.think ? [120] : [8, 20, 45];
    const mark = due.find((m) => silence.sec >= m && !silence.fired.has(m));
    if (mark) {
      silence.fired.add(mark);
      dispatch({ type: 'silence', seconds: mark });
    }
  }, 1000);

  function message(raw: string) {
    let msg: { event?: string; stream_sid?: string; start?: { stream_sid?: string; from?: string; media_format?: { encoding?: unknown; sample_rate?: unknown } }; media?: { payload?: string }; dtmf?: { digit?: string }; mark?: { name?: string } };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (closed) return;
    switch (msg.event) {
      case 'start': {
        if (stage !== 'starting') return;
        streamSid = msg.start?.stream_sid ?? msg.stream_sid ?? '';
        // The format only, never who is calling. Any other rate would sound wrong both ways.
        const format = msg.start?.media_format;
        const rate = Number(format?.sample_rate ?? RATE);
        console.log(`Phone audio: ${String(format?.encoding ?? 'unstated').slice(0, 20)}, ${rate} Hz`);
        if (rate !== RATE) {
          console.error(`Phone call closed: the Voicebot applet must send ${RATE} Hz audio`);
          return hangUp();
        }
        const id = patientFor(msg.start?.from, env);
        // The stage stays 'starting', so keys do nothing until it closes.
        if (!id) return push(own('unregistered', false), { type: 'hangup' });
        patient = id;
        if (resume()) return;
        toMenu(); // calls are in Hindi: no language question
        break;
      }
      case 'media':
        if (msg.media?.payload) media(msg.media.payload);
        break;
      case 'dtmf':
        if (msg.dtmf?.digit) key(msg.dtmf.digit);
        break;
      case 'mark':
        if (msg.mark?.name === markName) current?.done();
        break;
      case 'stop':
        close();
        break;
    }
  }

  return { message, close };
}

const errorOf = (body: unknown) => (body as { error?: string }).error;
