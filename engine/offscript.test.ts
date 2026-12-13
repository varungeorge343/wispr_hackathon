// Dev A: how the conversation copes with answers worded off-script, the way a mentor or a real patient
// would say them. Each group pairs the phrasings that must now work with ones whose behaviour must not change.
import { describe, expect, it } from 'vitest';
import { type Effect, type Event, type MachineState, initialState, step } from './machine';
import { buildBrief, emptyIntake } from './summary';

const STORY = 'teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai';
const URGENT_STORY = 'bahut zyada khoon aa raha hai aur chakkar aate hain';

interface Run {
  state: MachineState;
  effects: Effect[]; // from the last input only
  all: Effect[]; // from every input
}

/** Starts an intake (tap, no brief on the server) and feeds it her answers in order. */
function run(...said: string[]): Run {
  let state = initialState('hi', 'apt-sunita', false);
  state = step(state, { type: 'tap' }).state;
  state = step(state, { type: 'status', status: { status: 'none' } }).state;
  let effects: Effect[] = [];
  const all: Effect[] = [];
  for (const text of said) {
    const r = step(state, { type: 'utterance', text, lang: 'hi' });
    state = r.state;
    effects = r.effects;
    all.push(...r.effects);
  }
  return { state, effects, all };
}

const said = (effects: Effect[], key: string) => effects.filter((e) => e.type === 'say' && e.key === key);
const ended = (effects: Effect[]) => effects.find((e) => e.type === 'ended')?.type === 'ended' ? (effects.find((e) => e.type === 'ended') as Extract<Effect, { type: 'ended' }>).outcome : undefined;
const sent = (effects: Effect[]) => effects.some((e) => e.type === 'approve');
const summaryEn = (effects: Effect[]) => {
  const e = effects.find((x) => x.type === 'say' && x.key === 'summary');
  return e?.type === 'say' ? e.en : '';
};

/** Her story, then "bas" through follow-up and regather, so the read-back is playing. */
const atReadback = (...after: string[]) => run('haan', STORY, 'bas', 'bas', 'bas', ...after);

describe('are you alone?', () => {
  for (const text of ['haan', 'main akeli hoon', 'nahi koi nahi hai', 'koi nahi hai', 'No, I am alone', 'कोई नहीं है', 'नहीं, कोई नहीं है']) {
    it(`"${text}" means she is alone: the intake goes on`, () => {
      const r = run(text);
      expect(ended(r.effects)).toBeUndefined();
      expect(r.state.phase).toBe('open');
    });
  }

  for (const text of ['nahi', 'akeli nahi hoon', 'I am not alone', 'nahi pati saath mein hain', 'नहीं', 'अकेली नहीं हूँ']) {
    it(`"${text}" means someone is with her: the intake stops`, () => {
      const r = run(text);
      expect(ended(r.effects)).toBe('not_alone');
    });
  }

  it('a story told straight away is still kept as her answer', () => {
    const r = run(STORY);
    expect(r.state.phase).toBe('open');
    expect(r.state.data.utterances).toEqual([STORY]);
  });
});

describe('consent at the read-back', () => {
  it('"yes, but" with a correction is not consent: the correction is applied and read back', () => {
    const r = atReadback('haan lekin teen hafte nahi do mahine se hai');
    expect(sent(r.effects)).toBe(false);
    expect(r.state.phase).toBe('readback');
    expect(summaryEn(r.effects)).toContain('2 months');
  });

  for (const text of ['haan', 'haan bhej do', 'haan ji theek hai bhej dijiye', 'ji haan', 'yes, send it']) {
    it(`"${text}" sends`, () => {
      expect(sent(atReadback(text).effects)).toBe(true);
    });
  }
});

describe('saying she has finished', () => {
  for (const text of ['aur kuch nahi hai', 'bas itna hi hai ji', 'nahi bas itna hi']) {
    it(`"${text}" ends her answer and is not kept as part of her story`, () => {
      const r = run('haan', STORY, text);
      expect(r.state.phase).toBe('invite');
      expect(r.state.data.utterances).toEqual([STORY]);
    });
  }

  it('an answer that starts with "nahi" but says something is kept', () => {
    const r = run('haan', STORY, 'bas', 'nahi, badboo nahi hai');
    expect(r.state.phase).toBe('invite');
    expect(r.state.data.utterances).toContain('nahi, badboo nahi hai');
  });

  it('a symptom said with "bas" in it is not taken as finishing', () => {
    const r = run('haan', 'bas pet mein dard hai');
    expect(r.state.data.utterances).toEqual(['bas pet mein dard hai']);
  });
});

describe('urgent warning', () => {
  it('does not interrupt her while she is telling it', () => {
    const r = run('haan', URGENT_STORY);
    expect(said(r.effects, 'urgent')).toHaveLength(0);
    expect(r.state.phase).toBe('open');
  });

  it('flags the doctor, and she hears it once, at the read-back', () => {
    const r = run('haan', URGENT_STORY, 'bas', 'bas', 'bas');
    expect(said(r.all, 'urgent')).toHaveLength(1);
    expect(r.state.phase).toBe('readback');
    const brief = buildBrief(r.state.data, 'apt-sunita');
    expect(brief.urgent_flag).toBe(true);
    expect(brief.urgent_reason).toContain('heavy bleeding');
  });

  it('is not said for a story without a red flag', () => {
    const r = run('haan', STORY, 'bas', 'bas', 'bas');
    expect(said(r.all, 'urgent')).toHaveLength(0);
  });
});

describe('unusable replies at the read-back', () => {
  it('count again from zero after a correction that worked', () => {
    const r = atReadback('mujhe samajh nahi aaya', 'mujhe samajh nahi aaya', 'do mahine se hai', 'mujhe samajh nahi aaya', 'mujhe samajh nahi aaya');
    expect(ended(r.effects)).toBeUndefined();
    expect(r.state.phase).toBe('readback');
  });

  it('three in a row still end the intake unsent', () => {
    const r = atReadback('mujhe samajh nahi aaya', 'mujhe samajh nahi aaya', 'mujhe samajh nahi aaya');
    expect(ended(r.effects)).toBe('not_sent');
  });
});

describe('when the server cannot take it', () => {
  const sending = () => atReadback('haan').state;

  it('a cancelled or past appointment is told so, not "the doctor already has it"', () => {
    const r = step(sending(), { type: 'approved', ok: false, conflict: true, reason: 'closed' });
    expect(said(r.effects, 'appointment_closed')).toHaveLength(1);
    expect(said(r.effects, 'locked_out')).toHaveLength(0);
    expect(ended(r.effects)).toBe('closed');
  });

  it('a brief the doctor can already see still says locked out', () => {
    const r = step(sending(), { type: 'approved', ok: false, conflict: true, reason: 'locked' });
    expect(ended(r.effects)).toBe('locked');
  });

  it('a withdraw lost to the network keeps the menu open to try again', () => {
    let s = initialState('hi', 'apt-sunita', false);
    s = step(s, { type: 'tap' }).state;
    s = step(s, { type: 'status', status: { status: 'locked' } }).state;
    s = step(s, { type: 'utterance', text: 'wapas lo', lang: 'hi' }).state;
    expect(s.phase).toBe('withdrawing');
    const r = step(s, { type: 'withdrawn', ok: false });
    expect(said(r.effects, 'network_failed')).toHaveLength(1);
    expect(ended(r.effects)).toBeUndefined();
    expect(r.state.phase).toBe('postMenu');
  });

  it('with the model on, waits quietly and then reads the summary', () => {
    let s = initialState('hi', 'apt-sunita', true);
    s = step(s, { type: 'tap' }).state;
    s = step(s, { type: 'status', status: { status: 'none' } }).state;
    let last: Effect[] = [];
    const events: Event[] = ['haan', STORY, 'bas'].map((text): Event => ({ type: 'utterance', text, lang: 'hi' }));
    events.push({ type: 'understood', result: null }); // the model reads her story first
    for (const text of ['bas', 'bas']) events.push({ type: 'utterance', text, lang: 'hi' });
    for (const ev of events) ({ state: s, effects: last } = step(s, ev));
    expect(s.phase).toBe('summarising');
    const enrich = last.find((e) => e.type === 'enrich');
    expect(enrich).toBeDefined();
    expect(enrich).not.toHaveProperty('hold');
    expect(last.some(e => e.type === 'say')).toBe(false);
    expect(said(step(s, { type: 'enriched', result: null }).effects, 'summary')).toHaveLength(1);
  });
});

describe('common complaints in everyday wording', () => {
  const terms = (text: string) => {
    const d = emptyIntake('hi');
    d.utterances.push(text);
    return buildBrief(d, 'apt-sunita').terms.map((t) => t.clinical_term);
  };

  for (const [text, term] of [
    ['pichhle mahine se periods nahi aaye', 'missed period'],
    ['do mahine se period nahi aaya', 'missed period'],
    ['माहवारी नहीं आई', 'missed period'],
    ['sar ghoomta hai', 'dizziness'],
    ['सिर घूमता है', 'dizziness'],
    ['I have had stomach pain for two days', 'abdominal pain'],
    ['stomach ache since morning', 'abdominal pain'],
  ] as const) {
    it(`"${text}" is understood as ${term}`, () => {
      expect(terms(text)).toContain(term);
    });
  }

  it('dizziness is not dropped when said with nausea', () => {
    expect(terms('mujhe ulti jaisa lagta hai aur sar ghoomta hai')).toEqual(expect.arrayContaining(['nausea or vomiting', 'dizziness']));
  });
});

describe('cases found in review', () => {
  it('a long "someone is with me" still stops the intake', () => {
    expect(ended(run('nahi, mere pati abhi mere saath baithe hain').effects)).toBe('not_alone');
  });

  it('a story that says "saath mein" is not taken as someone being there', () => {
    const r = run('khujli ke saath mein jalan bhi hai');
    expect(ended(r.effects)).toBeUndefined();
    expect(r.state.data.utterances).toEqual(['khujli ke saath mein jalan bhi hai']);
  });

  it('"haan, do mahine" after "what should I change?" is the change, not consent', () => {
    const r = atReadback('nahi', 'haan, do mahine');
    expect(sent(r.effects)).toBe(false);
    expect(summaryEn(r.effects)).toContain('2 months');
  });

  it('"nahi hai" to a follow-up stays her answer, so the doctor sees it was answered', () => {
    const r = run('haan', STORY, 'bas', 'nahi hai');
    expect(r.state.data.utterances).toEqual([STORY, 'nahi hai']);
  });
});

describe('a request to wait at "are you alone?"', () => {
  for (const text of ['wait, yes I am alone', 'ruko haan main akeli hoon', 'haan akeli hoon, ek minute']) {
    it(`"${text}" pauses, though it also says she is alone`, () => {
      expect(ended(run(text).effects)).toBe('not_alone');
    });
  }

  it('"stop" inside her story is not a request to wait', () => {
    const r = run('mujhe khujli hai aur dard bhi stop nahi hota');
    expect(ended(r.effects)).toBeUndefined();
    expect(r.state.data.utterances).toHaveLength(1);
  });
});

describe('itching with a stated site', () => {
  for (const story of [
    'pet me dard aur niche khujli',
    'पेट में दर्द और नीचे भी खुजली',
    'private part mein bahut khujali aur pet me dard',
    'pet me dard aur नीचे itching',
    'kal se niche khujli aur pet me dard',
    'नीचे की तरफ बहुत खुजली होती है और पेट में दर्द है',
    'itching in my private parts and stomach pain',
  ]) {
    it(story, () => {
      const data = { ...emptyIntake('hi'), utterances: [story] };
      const b = buildBrief(data, 'a');
      expect(b.terms.map(t => t.clinical_term).sort()).toEqual(['abdominal pain', 'genital itching']);
      expect(b.summary_patient).toContain('नीचे खुजली');
      expect(b.summary_en).toMatch(/genital itching/i);
      expect(b.coverage.find(c => c.item_id === 'D4')?.answer).toBe('Genital itching');
    });
  }
  it('keeps the location when speech recognition ends a chunk just after “niche”', () => {
    const r = run('haan', 'pet me dard aur niche', 'khujli hai', 'bas', 'bas', 'bas');
    expect(summaryEn(r.effects)).toBe('Abdominal pain and genital itching.');
  });
  it('keeps the stated site when the helpers return only the word itching', () => {
    const data = { ...emptyIntake('hi'), utterances: ['pet me dard aur niche khujli'],
      english: ['stomach pain and itching'],
      ai: { symptoms: [{ clinical_term: 'itching', her_phrase: 'itching', quote: 'khujli' }], slots: {} } };
    const b = buildBrief(data, 'a');
    expect(b.terms.map(t => t.clinical_term)).toEqual(['abdominal pain', 'genital itching']);
    expect(b.summary_en).toBe('Abdominal pain and genital itching.');
  });
  it('keeps a shortened model quote inside the original denial', () => {
    const b = buildBrief({ ...emptyIntake('hi'), utterances: ['pet me dard aur niche khujli nahi'],
      ai: { symptoms: [{ clinical_term: 'itching', her_phrase: 'itch', quote: 'khujli' }], slots: {} } }, 'a');
    expect(b.terms.map(t => t.clinical_term)).toEqual(['abdominal pain']);
  });
  it('keeps independently reported itching elsewhere', () => {
    const b = buildBrief({ ...emptyIntake('hi'), utterances: ['niche bhi khujli aur haath me khujli'] }, 'a');
    expect(b.terms.map(t => t.clinical_term)).toEqual(['genital itching', 'itching']);
  });
  it.each(['niche pet me dard aur khujli', 'ghutne ke niche khujli', 'नीचे दर्द और हाथ में खुजली', 'pet me dard aur niche bhi khujli nahi', 'itching below my knee'])('does not assign a genital complaint for %s', story => {
    const b = buildBrief({ ...emptyIntake('hi'), utterances: [story] }, 'a');
    expect(b.terms.map(t => t.clinical_term)).not.toContain('genital itching');
  });
});
