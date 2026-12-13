import { describe, expect, it } from 'vitest';
import { extract, isConsent } from './extract';
import { type Effect, type Event, type MachineState, initialState, step } from './machine';
import { parseDictation } from './prescription';
import { buildBrief, emptyIntake, mergeAddition } from './summary';

const heard = (text: string): Event => ({ type: 'utterance', text });
const says = (effects: Effect[]) => effects.flatMap((e) => (e.type === 'say' ? [e.key] : []));
const run = (s: MachineState, ...events: Event[]) => events.reduce((r, ev) => step(r.state, ev), { state: s, effects: [] as Effect[] });
const start = (status: 'none' | 'locked') => run(initialState('hi', 'a'), { type: 'tap' }, { type: 'status', status: { status } }).state;
const brief = (text: string) => buildBrief({ ...emptyIntake('hi'), utterances: [text] }, 'a');
const rx = (text: string) => parseDictation(text)[0];
const covered = (text: string) => Object.entries(extract(text).slots).filter(([, v]) => v.status === 'covered').map(([k]) => k);

describe('off-script voice', () => {
  it('does not start when she says she is not alone', () => {
    for (const t of ['main akeli nahi hoon', 'मैं अकेली नहीं हूँ', 'abhi nahi', 'nahi mere pati saath mein baithe hain', 'mere pati saath mein hain']) {
      expect(step(start('none'), heard(t)).state.phase, t).toBe('waitAlone');
    }
    for (const t of ['haan', 'haan main akeli hoon', 'haan akeli hoon koi nahi hai', 'teen din se neend nahi aati mujhe']) expect(step(start('none'), heard(t)).state.phase, t).toBe('open');
  });

  it('does not withdraw when she says not to', () => {
    for (const t of ['wapas nahi lena', 'cancel mat karo', 'वापस मत लो']) expect(step(start('locked'), heard(t)).effects.some((e) => e.type === 'withdraw'), t).toBe(false);
    for (const t of ['wapas lo', 'nahi, wapas le lo', 'mat bhejo']) expect(step(start('locked'), heard(t)).effects.some((e) => e.type === 'withdraw'), t).toBe(true);
  });

  it('does not claim to erase what was already sent', () => {
    expect(says(step(start('locked'), heard('band karo')).effects)).toEqual(['kept']);
    expect(says(step(start('none'), heard('band karo')).effects)).toEqual(['discarded']);
  });

  it('takes natural ways of saying send it', () => {
    for (const t of ['हाँ भेज दें', 'हाँ भेज दीजिये', 'haan bhej dein', 'doctor ko bhej do', 'हाँ भेज देना']) expect(isConsent(t), t).toBe(true);
  });

  it('does not discard her summary because of unclear yeses', () => {
    let s = run(start('none'), heard('haan'), heard('teen hafte se safed paani'), heard('bas'), heard('bas')).state;
    if (s.phase === 'regather') s = step(s, heard('bas')).state;
    for (let i = 0; i < 4; i++) s = step(s, heard('haan theek se dekhiye zara')).state;
    expect(s.phase).toBe('readback');
  });

  it('does not treat a symptom as a command', () => {
    let s = run(start('none'), heard('haan')).state;
    for (const t of ['dobara khujli hui', 'bleeding stop', 'फिर से दर्द']) {
      const r = step(s, heard(t));
      expect(r.state.paused, t).toBe(false);
      expect(r.state.data.utterances.join(' '), t).toContain(t);
    }
  });
});

describe('no is not yes', () => {
  it('does not record what she denies', () => {
    for (const t of ['mujhe sugar nahi hai', 'doctor ko dikhaya nahi hai', 'dawa li nahi']) expect(covered(t), t).not.toContain(t.includes('sugar') ? 'B7' : t.includes('doctor') ? 'T2' : 'T1');
    expect(brief('pet mein dard hai, dard zyada nahi hai').summary_en).not.toContain('evere');
    expect(covered('neeche paani aa raha hai, paani ka rang peela nahi hai')).not.toContain('D1');
  });

  it('does not take an age for how long she has been ill', () => {
    for (const t of ['teen din se khujli hai, meri umar 28 saal hai', 'khujli hai, mera bachcha 2 saal ka hai', 'main 30 saal ki hoon, khujli hai']) {
      expect(brief(t).summary_en, t).not.toMatch(/(28|30|2) years/);
    }
    expect(brief('do saal se khujli hai').summary_en).toContain('2 years');
  });

  it('raises no urgent warning for what she denies, and keeps the real ones', () => {
    for (const t of ['pet se neeche dard hai', 'main pregnant nahi hoon, pet mein dard hai', 'behoshi nahi hui', 'tez bukhar nahi hai']) expect(extract(t).flags, t).toEqual([]);
    for (const t of ['bahut khoon nahi ruk raha', 'main pet se hoon aur dard hai', 'bahut zyada khoon aa raha hai', 'behosh ho gayi thi']) expect(extract(t).flags.length, t).toBeGreaterThan(0);
  });

  it('lets a later answer replace one she had not shared', () => {
    const merged = mergeAddition(brief('allergy pata nahi'), brief('mujhe koi allergy nahi hai'));
    expect(merged.coverage.find((c) => c.item_id === 'B9')?.status).toBe('covered');
  });
});

describe('off-script dictation', () => {
  const noDose = (t: string) => {
    for (const k of ['morning', 'afternoon', 'night', 'custom_times'] as const) expect(rx(t)[k], `${t} → ${k}`).toBeUndefined();
  };

  it('blanks doses it cannot read for certain', () => {
    noDose('Paracetamol 500 mg two tablets at 8 am and 8 pm');
    noDose('Paracetamol 2 tablets at 8 am and at night');
    noDose('Paracetamol 500 mg two at night');
    noDose('Metformin 500 half at night');
    noDose('Metformin 0.5 tablet at night');
    noDose('Metformin quarter tablet at night');
    noDose('Iron twice a day at night');
    expect(rx('Iron twice a day for night cramps')).toMatchObject({ morning: 1, night: 1 });
    expect(rx('Iron thrice a day for morning stiffness')).toMatchObject({ morning: 1, afternoon: 1, night: 1 });
    expect(rx('Thyroxine at 6 am').custom_times).toEqual(['06:00']);
  });

  it('never shortens a long course or takes the illness for it', () => {
    expect(rx('Iron 1-0-1 for seventy five days').days).toBe(75);
    expect(rx('Iron 1-0-1 for a hundred and five days').days).toBeUndefined();
    expect(rx('Paracetamol 1-0-1 for fever since 3 days').days).toBeUndefined();
  });

  it('refuses other medicines that are not daily', () => {
    for (const t of ['Iron on Mondays at night', 'Iron fortnightly at night', 'Fluconazole single dose at night']) expect(rx(t).unsupported, t).toBeTruthy();
  });

  it('does not swallow instructions into the reason', () => {
    for (const t of ['Paracetamol 1-0-1 for pain if fever comes', 'Paracetamol 1-0-1 for pain and stop if rash']) expect(rx(t).unread, t).not.toBe('');
  });
});
