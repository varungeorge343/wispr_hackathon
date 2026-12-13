import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { type Lang, isNo } from '../../engine/extract';
import { type MachineState, type Phase, initialState, step } from '../../engine/machine';
import script from '../../engine/script.json';
import phoneJson from './phone.json';
import { createStore } from '../store';
import { CHUNK, Turn, chunks, stripWav, wav } from './audio';
import { keyWord, menuChoice, patientFor } from './menu';
import { createCall, type CallDeps } from './session';
import { PATH, allowed, attachPhone } from './socket';

const LANGS: Lang[] = ['hi', 'ta', 'bn', 'mr'];

describe('call audio', () => {
  it('cuts speech into chunks Exotel accepts, padded with silence', () => {
    const out = chunks(Buffer.alloc(CHUNK + 10, 1));
    expect(out.map((c) => c.length)).toEqual([CHUNK, CHUNK]);
    expect(out[1][9]).toBe(1);
    expect(out[1][10]).toBe(0);
    expect(CHUNK % 320).toBe(0);
  });

  it('wraps her samples as WAV and unwraps it again', () => {
    const pcm = Buffer.from([1, 2, 3, 4]);
    const file = wav(pcm);
    expect([file.length, file.toString('ascii', 0, 4), file.readUInt32LE(24)]).toEqual([48, 'RIFF', 8000]);
    expect(stripWav(file)).toEqual(pcm);
    expect(stripWav(pcm)).toEqual(pcm);
  });

  it('ends her turn after a quiet stretch and drops plain noise', () => {
    const turn = new Turn();
    const feed = (level: number, times: number) => {
      let done: Buffer | undefined;
      for (let i = 0; i < times; i++) done ??= turn.push(frame(level)).done;
      return done;
    };
    expect(feed(20, 100)).toBeUndefined();
    expect(feed(5000, 10)).toBeUndefined();
    expect(feed(20, 20)).toBeDefined();
    feed(5000, 1); // a click
    expect(feed(20, 30)).toBeUndefined();
  });
});

describe('a noisy line', () => {
  it('still ends her turn', () => {
    const turn = new Turn();
    let ms = 0;
    let ended: number | undefined;
    for (const [level, times] of [[1500, 10], [9000, 10], [1500, 20]] as const) {
      for (let i = 0; i < times; i++) {
        ms += 100;
        if (turn.push(frame(level)).done) ended ??= ms;
      }
    }
    expect(ended).toBeLessThanOrEqual(4000);
  });
});

describe('who is calling', () => {
  const env = { PHONE_PATIENT_NUMBER: '+91 98765 43210' };
  it('matches the last ten digits only', () => {
    expect(patientFor('09876543210', env)).toBe('apt-sunita');
    expect(patientFor('+919876543210', env)).toBe('apt-sunita');
    expect(patientFor('+919876500000', env)).toBeNull();
    expect(patientFor('+919876543210', {})).toBeNull();
    expect(patientFor(undefined, env)).toBeNull();
  });
});

describe('keys in the intake', () => {
  const at = (phase: Phase, lang: Lang, extra: Partial<MachineState> = {}): MachineState => {
    const s = initialState(lang, 'apt-sunita');
    return { ...s, phase, ...extra, data: { ...s.data, utterances: ['teen din se khujli'] } };
  };
  const press = (s: MachineState, digit: string) => {
    const text = keyWord(digit, s.phase, s.lang);
    expect(text).not.toBeNull();
    return step(s, { type: 'utterance', text: text! }).state;
  };

  it.each(LANGS)('mean the same in %s, and never change the language', (lang) => {
    const cases: [MachineState, string, Phase][] = [
      [at('greeting', lang), '1', 'open'],
      [at('greeting', lang), '2', 'waitAlone'],
      [at('open', lang, { heard: true }), '#', 'invite'],
      [at('readback', lang), '1', 'sending'],
      [at('readback', lang), '2', 'edit'],
      [at('slot', lang), '1', 'booking'],
      [at('postMenu', lang), '1', 'regather'],
      [at('postMenu', lang), '2', 'withdrawing'],
    ];
    for (const [state, digit, phase] of cases) {
      const next = press(state, digit);
      expect(`${state.phase} ${digit} → ${next.phase}`).toBe(`${state.phase} ${digit} → ${phase}`);
      expect(next.lang).toBe(lang);
    }
    expect(press(at('slot', lang), '2').slot).toBe(1);
  });

  it('takes a spoken "illē" as skipping the follow-up', () => {
    const next = step(at('invite', 'ta'), { type: 'utterance', text: 'இல்லே' }).state;
    // The next question is asked, and nothing is added to her story.
    expect(next.askedGroups).toHaveLength(1);
    expect(next.data.utterances).toEqual(['teen din se khujli']);
  });

  it('are ignored where they would be read as her story', () => {
    expect(keyWord('1', 'open', 'hi')).toBeNull();
    expect(keyWord('#', 'readback', 'hi')).toBeNull();
    expect(keyWord('*', 'open', 'ta')).toBe('dobara');
  });
});

describe('spoken choices', () => {
  it.each([
    ['मुझे अपनी तकलीफ़ बतानी है', 'tell'],
    ['समय', 'time'],
    ['दवाई', 'medicines'],
    ['मेरी दवाइयाँ', 'medicines'],
    ['சொல்ல வேண்டும்', 'tell'],
    ['நேரம்', 'time'],
    ['மருந்துகள்', 'medicines'],
    ['বলব', 'tell'],
    ['সময়', 'time'],
    ['ওষুধ', 'medicines'],
    ['सांगायचं आहे', 'tell'],
    ['वेळ', 'time'],
    ['औषधे', 'medicines'],
    ['फिर से', 'repeat'],
    ['बस', 'bye'],
    ['समय बताना', 'time'],
    ['मैंने दवा ली पर खुजली अभी भी बहुत ज़्यादा है', 'tell'],
  ])('understands "%s"', (said, choice) => {
    expect(menuChoice(said)).toBe(choice);
  });

  it('does not guess when two choices are heard, as when the menu itself echoes', () => {
    expect(menuChoice('समय के लिए समय, दवाई के लिए दवाई')).toBeNull();
    expect(menuChoice('हम्म')).toBeNull();
    expect(menuChoice('मुझे तीन हफ़्ते से नीचे बहुत खुजली हो रही है')).toBe('tell');
  });

  it('takes the spoken Tamil "illē" as a no', () => {
    expect(isNo('இல்லே.')).toBe(true);
  });

});

describe('the stream password', () => {
  const basic = (pass: string) => `Basic ${Buffer.from(`phone:${pass}`).toString('base64')}`;

  it('needs the secret', () => {
    expect(allowed(basic('s3cret'), 's3cret')).toBe(true);
    expect(allowed(basic('wrong'), 's3cret')).toBe(false);
    expect(allowed(undefined, 's3cret')).toBe(false);
    expect(allowed(basic(''), '')).toBe(false);
    expect(allowed(basic('s3cret'), undefined)).toBe(false);
  });

  it('guards the socket', async () => {
    const server = createServer();
    attachPhone(server, { PHONE_STREAM_SECRET: 's3cret' });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}${PATH}`;
    const open = (authorization?: string) =>
      new Promise<boolean>((resolve) => {
        const ws = new WebSocket(url, authorization ? { headers: { authorization } } : {});
        ws.on('open', () => (ws.close(), resolve(true)));
        ws.on('error', () => resolve(false));
      });
    expect(await open()).toBe(false);
    expect(await open(basic('wrong'))).toBe(false);
    expect(await open(basic('s3cret'))).toBe(true);
    server.close();
  });
});

// ---------- whole calls, with a pretend Exotel and a pretend speech service ----------

function frame(level: number): Buffer {
  const b = Buffer.alloc(1600); // 100 ms
  for (let i = 0; i < b.length; i += 2) b.writeInt16LE(i % 4 ? level : -level, i);
  return b;
}

/** What the server keeps between one call and the next. */
const server = () => ({ store: createStore(), held: new Map() as CallDeps['held'] });

function phone(env: CallDeps['env'] = { SARVAM_API_KEY: 'k', PHONE_PATIENT_NUMBER: '9876543210' }, from = '09876543210', shared = server(), extract: CallDeps['extract'] = async () => ({ code: 503, body: {} })) {
  const { store, held: kept } = shared;
  const said: string[] = [];
  const sent: { event: string }[] = [];
  const replies: string[] = [];
  let hungUp = false;
  const held = { on: false };
  const speech = {
    speak: vi.fn(async (body: { text: string }) => {
      said.push(body.text);
      return { code: 200, body: {}, audio: Buffer.alloc(320) };
    }),
    transcribe: vi.fn(async () => ({ code: 200, body: { text: replies.shift() ?? '' } })),
  } as unknown as CallDeps['speech'];
  const call = createCall(
    {
      send: (data) => {
        const msg = JSON.parse(data);
        sent.push(msg);
        if (msg.event === 'mark' && !held.on) queueMicrotask(() => call.message(data)); // played at once
      },
      close: () => (hungUp = true),
    },
    { store, speech, extract, env, cache: new Map(), held: kept },
  );
  const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  const send = (msg: object) => call.message(JSON.stringify(msg));
  return {
    store,
    said,
    sent,
    speech,
    held,
    hungUp: () => hungUp,
    tick,
    async start(sample_rate = '8000') {
      send({ event: 'start', stream_sid: 'MZ1', start: { stream_sid: 'MZ1', from, media_format: { encoding: 'raw', sample_rate } } });
      await tick();
    },
    async key(digit: string) {
      send({ event: 'dtmf', dtmf: { digit } });
      await tick();
    },
    async say(text: string) {
      replies.push(text);
      for (let i = 0; i < 8; i++) send({ event: 'media', media: { payload: frame(5000).toString('base64') } });
      for (let i = 0; i < 16; i++) send({ event: 'media', media: { payload: frame(10).toString('base64') } });
      await tick();
    },
    end: () => send({ event: 'stop' }),
  };
}

const lines = script.lines;
const phoneLines = phoneJson.lines;

describe('a call', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Menu 1, "are you alone?" yes, her story, hash, and on to the read-back. */
  async function toReadback(p: ReturnType<typeof phone>) {
    await p.start();
    await p.key('1');
    expect(p.said).toContain(lines.greeting.hi);
    await p.key('1');
    expect(p.said).toContain(lines.open_question.hi);
    await p.say('तीन हफ़्ते से नीचे सफ़ेद पानी आ रहा है, बहुत खुजली भी है');
    await p.key('#'); // that is her story
    await p.key('#'); // no more follow-ups
    await p.key('#'); // nothing more to add
    expect(p.said).toContain(lines.summary_intro.hi);
  }

  it('takes her problem and sends it only after she presses 1', async () => {
    const p = phone();
    await toReadback(p);
    expect(p.store.status('apt-sunita').body.status).toBe('none');
    await p.key('1');
    expect(p.said).toContain(lines.sent.hi);
    expect(p.store.status('apt-sunita').body.status).toBe('locked');
    p.end();
  });

  it('keeps a privacy answer and an edit-mode yes from authorizing disclosure', async () => {
    const p = phone();
    await toReadback(p);
    await p.say('अकेली हूँ');
    expect(p.store.doctorBrief('apt-sunita').code).toBe(404);
    await p.key('2');
    await p.say('हाँ');
    expect(p.store.doctorBrief('apt-sunita').code).toBe(404);
    await p.say('हाँ भेज दो');
    expect(p.store.status('apt-sunita').body.status).toBe('locked');
    expect(p.said.filter(line => line === lines.sent.hi)).toHaveLength(1);
    p.end();
  });

  it('ignores an extraction completed after a privacy key, then retries on wake', async () => {
    let release!: () => void;
    let calls = 0;
    const p = phone(undefined, undefined, server(), async () => {
      if (++calls === 1) await new Promise<void>(r => { release = r; });
      return { code: 502, body: {} };
    });
    await p.start();
    await p.key('1');
    await p.key('1');
    await p.say('बहुत खुजली है');
    for (let i = 0; i < 3; i++) await p.key('#');
    expect(calls).toBe(1);
    await p.key('0');
    const written = vi.mocked(p.speech.transcribe).mock.calls.length;
    await p.say('हाँ');
    release();
    await p.tick(5000);
    expect(p.speech.transcribe).toHaveBeenCalledTimes(written);
    expect(p.said).not.toContain(lines.summary_intro.hi);
    await p.key('5');
    expect(calls).toBe(2);
    expect(p.said).toContain(lines.summary_intro.hi);
    p.end();
  });

  it('does not send on a 1 pressed over the summary, before the question', async () => {
    const p = phone();
    await toReadback(p);
    // Hold the next mark back: the summary is still playing.
    let release = () => {};
    vi.mocked(p.speech.speak).mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve({ code: 200, body: {}, audio: Buffer.alloc(320) }))));
    await p.key('*'); // say it all again
    await p.key('1'); // over the repeated summary
    release();
    await p.tick();
    expect(p.store.status('apt-sunita').body.status).toBe('none');
    p.end();
  });

  it('reads her appointment time and her medicines from the menu', async () => {
    const p = phone();
    p.store.prescribe({ appointment_id: 'apt-sunita', items: [{ medicine: 'Paracetamol 500 mg', morning: 1, afternoon: 0, night: 1, food: 'after', days: 5, units: 1, unit: 'strip', purpose_id: 'pain_fever' }] });
    await p.start();
    await p.key('2');
    expect(p.said.some((t) => t.includes('30 नवंबर') && t.includes('4:30'))).toBe(true);
    await p.key('3');
    expect(p.said.some((t) => t.startsWith('Paracetamol 500 mg') && t.includes('खाना खाने के बाद'))).toBe(true);
    p.end();
  });

  it('hears an answer given while the keys are being explained', async () => {
    const p = phone();
    vi.mocked(p.speech.speak).mockImplementation(async (body) => {
      const { text } = body as { text: string };
      p.said.push(text);
      if (text.startsWith('हाँ के लिए')) p.held.on = true; // the hint is still playing
      return { code: 200, body: {}, audio: Buffer.alloc(320) };
    });
    await p.start();
    await p.key('1');
    await p.say('हाँ');
    expect(p.said).toContain(lines.open_question.hi);
    expect(p.said).not.toContain(lines.silence_8.hi);
    p.end();
  });

  it('sends on a 1 pressed over "no hurry", which comes after the question', async () => {
    const p = phone();
    await toReadback(p);
    p.held.on = true; // the reminder is still playing when she presses
    await p.tick(9000);
    expect(p.said).toContain(lines.silence_8.hi);
    await p.key('1');
    p.held.on = false;
    await p.tick(2000);
    expect(p.store.status('apt-sunita').body.status).toBe('locked');
    p.end();
  });

  it('closes a call whose audio is not 8 kHz', async () => {
    const p = phone();
    await p.start('16000');
    expect(p.hungUp()).toBe(true);
    expect(p.said).toHaveLength(0);
  });

  it('adds to what she already sent', async () => {
    const p = phone();
    await toReadback(p);
    await p.key('1');
    await p.key('1'); // the menu again: it was sent already
    expect(p.said).toContain(lines.post_menu.hi);
    await p.key('1'); // add
    await p.say('पेशाब में जलन भी है');
    await p.key('#');
    await p.key('1');
    p.store.setDemoState({ now: '2026-11-30T16:25:00+05:30' });
    expect((p.store.doctorBrief('apt-sunita').body as { updates?: unknown[] }).updates).toHaveLength(1);
    p.end();
  });

  it('books a time by keypad when she has none', async () => {
    const p = phone();
    p.store.setUnbooked(true);
    await toReadback(p);
    await p.key('1'); // send: a time is needed first
    expect(p.said).toContain(lines.offer_slots.hi);
    await p.key('1'); // morning
    expect(p.said).toContain(lines.booked_0.hi);
    expect(p.store.status('apt-sunita').body.status).toBe('locked');
    p.end();
  });

  it('says how to resume after a long silence, and resumes on any key', async () => {
    const p = phone();
    await p.start();
    await p.key('1');
    await p.tick(60_000);
    expect(p.said.at(-1)).toContain('कोई भी बटन');
    await p.key('5');
    expect(p.said).toContain(lines.resume.hi);
    p.end();
  });

  it.each(['रुको', 'नहीं'])('after "%s" hears nothing until a key is pressed', async (stop) => {
    const p = phone();
    await p.start();
    await p.key('1');
    await p.say(stop); // paused, or not alone
    const sent = vi.mocked(p.speech.transcribe).mock.calls.length;
    const spoken = p.said.length;
    await p.say('हाँ');
    expect(p.speech.transcribe).toHaveBeenCalledTimes(sent);
    expect(p.said).toHaveLength(spoken);
    await p.key('5');
    expect(p.said.length).toBeGreaterThan(spoken);
    p.end();
  });

  it('can be done without pressing a single key', async () => {
    const p = phone();
    await p.start();
    await p.say('हिन्दी');
    await p.say('बताना है');
    expect(p.said).toContain(lines.greeting.hi);
    await p.say('हाँ');
    await p.say('तीन हफ़्ते से नीचे सफ़ेद पानी आ रहा है, बहुत खुजली भी है');
    for (let i = 0; i < 60 && !p.said.includes(lines.summary_intro.hi); i++) {
      await p.tick(1000);
      // Each follow-up is answered "no".
      if (i % 6 === 5 && !p.said.includes(lines.summary_intro.hi)) await p.say('नहीं');
    }
    expect(p.said).toContain(lines.summary_intro.hi);
    await p.say('हाँ');
    expect(p.store.status('apt-sunita').body.status).toBe('locked');
    await p.say('समय');
    expect(p.said.some((t) => t.includes('30 नवंबर'))).toBe(true);
    await p.say('बस');
    await p.tick(2000);
    expect(p.hungUp()).toBe(true);
  });

  it('turns away a number it does not know', async () => {
    const p = phone(undefined, '+911111111111');
    await p.start();
    await p.tick();
    expect(p.said).toHaveLength(1);
    expect(p.hungUp()).toBe(true);
  });

  it('gives up on a silent caller', async () => {
    const p = phone();
    await p.start();
    await p.tick(40_000);
    expect(p.hungUp()).toBe(true);
  });

  // ---------- a call that drops ----------

  it('still sends when the call drops while the booked time is being said', async () => {
    const p = phone();
    p.store.setUnbooked(true);
    await toReadback(p);
    await p.key('1'); // send: a time is needed first
    p.held.on = true; // "your time is kept" is still playing
    await p.key('1'); // morning
    p.end();
    expect(p.store.status('apt-sunita').body.status).toBe('locked');
  });

  /** Language, menu, alone, her story, and then the line goes dead. */
  async function cutMidStory(shared = server()) {
    const first = phone(undefined, undefined, shared);
    await first.start();
    await first.key('1');
    await first.key('1');
    await first.say('तीन हफ़्ते से नीचे सफ़ेद पानी आ रहा है, बहुत खुजली भी है');
    first.end();
    return shared;
  }

  it('picks up where she was when she calls back, but only after a key', async () => {
    const shared = await cutMidStory();
    const p = phone(undefined, undefined, shared);
    await p.start();
    expect(p.said).toEqual([phoneLines.cut_off.hi]);
    await p.say('हाँ'); // not heard: someone else may be holding the phone
    expect(p.speech.transcribe).not.toHaveBeenCalled();
    await p.key('5');
    expect(p.said).toContain(lines.resume.hi);
    await p.key('#');
    await p.key('#');
    await p.key('#');
    expect(p.said.join(' ')).toMatch(/खुजली/); // her first call's words are in the summary
    await p.key('1');
    expect(p.store.status('apt-sunita').body.status).toBe('locked');
    p.end();
  });

  it('keeps a cut call for ten minutes only', async () => {
    const shared = await cutMidStory();
    await vi.advanceTimersByTimeAsync(10 * 60_000 + 1);
    expect(shared.held.size).toBe(0);
    const p = phone(undefined, undefined, shared);
    await p.start();
    expect(p.said).not.toContain(phoneLines.cut_off.hi);
    p.end();
  });

  it('does not stretch the ten minutes for a caller who never presses a key', async () => {
    const shared = await cutMidStory();
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    const second = phone(undefined, undefined, shared);
    await second.start();
    second.end();
    await vi.advanceTimersByTimeAsync(4 * 60_000 + 1);
    expect(shared.held.size).toBe(0);
  });

  it('forgets a cut call when the demo is reset', async () => {
    const shared = await cutMidStory();
    shared.store.reset();
    const p = phone(undefined, undefined, shared);
    await p.start();
    expect(p.said).not.toContain(phoneLines.cut_off.hi);
    p.end();
  });

  it('writes the summary again if the call dropped while it was being written', async () => {
    const shared = server();
    const hangs = () => new Promise<never>(() => {});
    const first = phone(undefined, undefined, shared, hangs);
    await first.start();
    await first.key('1');
    await first.key('1');
    await first.say('तीन हफ़्ते से नीचे सफ़ेद पानी आ रहा है, बहुत खुजली भी है');
    await first.key('#');
    await first.key('#');
    await first.key('#');
    expect(first.said).not.toContain(lines.summary_intro.hi);
    first.end();
    const p = phone(undefined, undefined, shared);
    await p.start();
    await p.key('5');
    expect(p.said).toContain(lines.summary_intro.hi);
    p.end();
  });
});

describe('a caller who does not wait', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const cleared = (p: ReturnType<typeof phone>) => p.sent.filter((m) => m.event === 'clear').length;

  it('goes to the Hindi menu at once, with no language question', async () => {
    const p = phone();
    await p.start();
    expect(p.said).toEqual([phoneLines.menu.hi]);
    p.end();
  });

  it('stops the menu as soon as she speaks, and takes her choice', async () => {
    const p = phone();
    p.held.on = true; // the menu is still playing
    await p.start();
    await p.say('बताना');
    expect(cleared(p)).toBeGreaterThan(0);
    expect(p.said).toContain(lines.greeting.hi);
    p.end();
  });

  it('does not take a "haan" spoken over the summary as consent', async () => {
    const p = phone();
    await p.start();
    await p.key('1');
    await p.key('1');
    await p.say('तीन हफ़्ते से नीचे सफ़ेद पानी आ रहा है, बहुत खुजली भी है');
    await p.key('#');
    await p.key('#');
    p.held.on = true; // the summary is still playing
    await p.key('#');
    expect(p.said).toContain(lines.summary_intro.hi);
    await p.say('हाँ');
    expect(p.store.status('apt-sunita').body.status).toBe('none');
    p.end();
  });
});
