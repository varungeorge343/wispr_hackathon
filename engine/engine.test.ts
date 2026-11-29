import { describe, expect, it } from 'vitest';
import type { BriefInput } from '../shared/types';
import { type Group, extract, isNo, isYes, normalise } from './extract';
import { buildFollowUp } from './invitation';
import { type Effect, type MachineState, type Event, initialState, step } from './machine';
import { applyEdit, buildBrief, coverageOf, emptyIntake } from './summary';

const SUNITA = 'teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai';
const SUNITA_DEVANAGARI = 'तीन हफ़्ते से नीचे सफ़ेद पानी आ रहा है बहुत खुजली भी है';

function intakeOf(...utterances: string[]) {
  const d = emptyIntake('hi');
  d.utterances.push(...utterances);
  return d;
}
const status = (brief: BriefInput, id: string) => brief.coverage.find((c) => c.item_id === id)?.status;

describe('extract', () => {
  for (const [name, text] of [['romanised', SUNITA], ['Devanagari', SUNITA_DEVANAGARI]]) {
    it(`covers problem, duration and severity and picks discharge (${name})`, () => {
      const ex = extract(text);
      expect(ex.duration).toEqual({ n: '3', unit: 'week' });
      expect(ex.severity).toBe('Severe');
      expect(ex.modules).toContain('discharge');
      expect(ex.terms.map((t) => t.id)).toEqual(['discharge', 'itch']);
      const brief = buildBrief(intakeOf(text), 'apt-sunita');
      expect(status(brief, 'C1')).toBe('covered');
      expect(status(brief, 'C2')).toBe('covered');
      expect(status(brief, 'C3')).toBe('covered');
      expect(status(brief, 'D1')).toBe('not_asked'); // "safed paani" is the complaint, not an answer about colour
    });
  }

  it('folds spelling variants', () => {
    expect(normalise('Paani')).toBe(normalise('pani'));
    expect(normalise('chakkar')).toBe(normalise('chakar'));
    expect(normalise('सफ़ेद')).toBe(normalise('सफेद'));
  });

  it('marks a declined topic as did not share', () => {
    const brief = buildBrief(intakeOf(SUNITA, 'badboo ka pata nahi'), 'a');
    expect(status(brief, 'D2')).toBe('did_not_share');
  });

  it('reads yes and no in both scripts', () => {
    expect(isYes('haan')).toBe(true);
    expect(isYes('हाँ, भेज दो')).toBe(true);
    expect(isNo('nahi')).toBe(true);
    expect(isNo('नहीं')).toBe(true);
    expect(isYes('nahi')).toBe(false);
  });

  it('finds red flags', () => {
    const brief = buildBrief(intakeOf('bahut zyada khoon aa raha hai aur chakkar bhi aate hain'), 'a');
    expect(brief.urgent_flag).toBe(true);
    expect(brief.urgent_reason).toBe('heavy bleeding with dizziness');
    expect(buildBrief(intakeOf(SUNITA), 'a').urgent_flag).toBe(false);
  });
});

describe('your voice test (testing/v1)', () => {
  const HEARD = 'मुझे 2 दिन से मेरे नीचे कुछ पीले रंग का दिख रहा है मुझे पता नहीं की क्या है मुझे उधर खुजली भी हो रहा है बहुत';
  const answer = (brief: BriefInput, id: string) => brief.coverage.find((c) => c.item_id === id)?.answer;
  const DEVANAGARI = /[ऀ-ॿ]/;

  it('reads the whole unpunctuated sentence', () => {
    const brief = buildBrief(intakeOf(HEARD), 'a');
    expect(brief.summary_en).toBe('For 2 days: possibly vaginal discharge and genital itching, severe. Discharge is yellowish.');
    expect(answer(brief, 'C2')).toBe('2 days');
    expect(answer(brief, 'C3')).toBe('Severe');
    expect(answer(brief, 'D1')).toBe('Yellowish');
    expect(status(brief, 'D4')).toBe('covered');
    expect(brief.terms.find((t) => t.clinical_term === 'possibly vaginal discharge')?.confidence).toBe('Low');
  });

  it('"I don\'t know what it is" is not a refusal, but "don\'t know about the smell" still is', () => {
    expect(status(buildBrief(intakeOf(HEARD), 'a'), 'D1')).toBe('covered');
    const brief = buildBrief(intakeOf(`${SUNITA} badboo ka pata nahi aur peshab mein jalan hai`), 'a');
    expect(status(brief, 'D2')).toBe('did_not_share');
    expect(status(brief, 'U1')).toBe('covered');
  });

  it('gives the doctor English only, even when nothing is understood', () => {
    for (const said of [[HEARD], ['मुझे कुछ अजीब सा लगता है'], [SUNITA, 'मुझे एलर्जी है पेनिसिलिन से']]) {
      const brief = buildBrief(intakeOf(...said), 'a');
      expect(brief.summary_en).not.toMatch(DEVANAGARI);
      for (const c of brief.coverage) expect(c.answer).not.toMatch(DEVANAGARI);
    }
    expect(buildBrief(intakeOf('मुझे कुछ अजीब सा लगता है'), 'a').summary_en).toContain('not understood');
  });

  it('notes an answer it did not understand under the question asked', () => {
    const d = intakeOf(SUNITA, 'pehle se zyada pareshan karta hai');
    d.answers = [{ index: 1, itemIds: ['C5', 'C7'] }];
    const brief = buildBrief(d, 'a');
    expect(answer(brief, 'C5')).toBe('Answered, not understood: ask her');
    expect(answer(brief, 'C7')).toBe('Answered, not understood: ask her');
    d.utterances[1] = 'pata nahi';
    expect(status(buildBrief(d, 'a'), 'C5')).toBe('did_not_share');
    d.utterances[1] = 'badh raha hai';
    expect(answer(buildBrief(d, 'a'), 'C5')).toBe('Getting worse');
    expect(status(buildBrief(d, 'a'), 'C7')).toBe('not_asked');
  });

  it('a corrected duration also changes her quoted words in the read-back', () => {
    const { data } = applyEdit(intakeOf('मुझे कुछ अजीब सा लगता है दो दिन से'), 'teen din, do din nahi');
    const brief = buildBrief(data, 'a');
    expect(brief.summary_patient).toContain('तीन दिन से');
    expect(brief.summary_patient).not.toContain('दो दिन');
    expect(brief.summary_en).toContain('For 3 days');
  });

  it('the greeting does not promise that nothing is saved', () => {
    const greeting = initialState('hi', 'a');
    const r = step(step(greeting, { type: 'tap' }).state, { type: 'status', status: { status: 'none' } });
    const line = r.effects.find((e) => e.type === 'say');
    expect(line && line.type === 'say' && line.text).not.toContain('सेव');
    expect(line && line.type === 'say' && line.en).not.toContain('saved');
  });

  it('records which questions each follow-up answer was for', () => {
    const r = [{ type: 'tap' }, { type: 'status', status: { status: 'none' } }, { type: 'utterance', text: 'haan' }, { type: 'utterance', text: SUNITA }, { type: 'utterance', text: 'bas' }, { type: 'utterance', text: 'pehle se zyada' }, { type: 'utterance', text: 'pareshan karta hai' }] as Event[];
    let s = initialState('hi', 'a');
    for (const ev of r) s = step(s, ev).state;
    expect(s.data.answers).toEqual([{ index: 1, itemIds: ['D1', 'D2'] }]);
  });
});

describe('follow-up question', () => {
  const after = (asked: Group[] = [], ...utterances: string[]) => buildFollowUp(coverageOf(intakeOf(...utterances)), 'hi', asked);

  it('asks only about what comes with the problem, once, with at most two topics', () => {
    const first = after([], SUNITA)!;
    expect(first.group).toBe('associated');
    expect(first.itemIds).toEqual(['D1', 'D2']);
    expect(first.text).not.toContain('बढ़');
    expect(first.text).not.toContain('महीना');
    expect(after(['associated'], SUNITA)).toBeNull();
  });

  it('never names intimate topics', () => {
    const first = after([], SUNITA)!;
    expect(first.itemIds).not.toContain('S1');
    expect(first.itemIds).not.toContain('B6');
  });

  it('says she may skip it', () => {
    expect(after([], SUNITA)!.text).toContain('छोड़');
  });

  it('skips a topic she has already covered', () => {
    expect(after([], SUNITA, 'paani peela sa hai')!.itemIds).not.toContain('D1');
  });
});

describe('summary and edits', () => {
  const scenarioA = () => intakeOf(SUNITA, 'badh raha hai, ghar ka nuskha kiya tha, aur paani peela sa hai', 'peshab mein jalan bhi hoti hai aur pati ko bhi khujli hai');

  it('builds both summaries from templates and glossary terms', () => {
    const brief = buildBrief(scenarioA(), 'apt-sunita');
    expect(brief.summary_en).toContain('For 3 weeks: vaginal discharge and itching, severe.');
    expect(brief.summary_en).toContain('Getting worse.');
    expect(brief.summary_en).toContain('Discharge is yellowish.');
    expect(brief.summary_patient).toContain('तीन हफ़्ते से');
    expect(status(brief, 'U1')).toBe('covered');
    expect(status(brief, 'B9')).toBe('not_asked');
  });

  it('does not read back "white water" once she has said it is another colour', () => {
    const brief = buildBrief(intakeOf(SUNITA, 'ab paani peela sa ho gaya hai, badboo nahi hai'), 'a');
    expect(brief.summary_patient).toContain('नीचे से पानी आने');
    expect(brief.summary_patient).not.toContain('सफ़ेद पानी');
    expect(brief.summary_patient).toContain('पानी पीला-सा है');
    expect(brief.summary_en).toContain('vaginal discharge');
    expect(brief.summary_en).toContain('Discharge is yellowish.');
  });

  it('keeps her "safed paani" when the colour is white or not known', () => {
    expect(buildBrief(intakeOf(SUNITA), 'a').summary_patient).toContain('सफ़ेद पानी');
    expect(buildBrief(intakeOf(SUNITA, 'paani safed hai'), 'a').summary_patient).toContain('सफ़ेद पानी');
  });

  it('"pati wali baat mat bhejo" removes it everywhere', () => {
    const { data, changed } = applyEdit(scenarioA(), 'pati wali baat mat bhejo');
    expect(changed).toBe(true);
    const brief = buildBrief(data, 'a');
    expect(status(brief, 'S1')).toBe('removed');
    expect(brief.summary_patient).not.toContain('pati');
    expect(brief.summary_en).not.toContain('pati');
  });

  it('"do mahine, teen hafte nahi" corrects the duration', () => {
    const { data, changed } = applyEdit(intakeOf(SUNITA), 'do mahine, teen hafte nahi');
    expect(changed).toBe(true);
    const brief = buildBrief(data, 'a');
    expect(brief.summary_en).toContain('For 2 months');
    expect(brief.summary_patient).toContain('दो महीने से');
    expect(brief.coverage.find((c) => c.item_id === 'C2')?.answer).toBe('2 months');
  });

  it('removing a term drops it from both summaries and the term list', () => {
    const { data } = applyEdit(intakeOf(SUNITA, 'body mein garmi bhi lagti hai'), 'garmi wali baat hata do');
    const brief = buildBrief(data, 'a');
    expect(brief.terms.map((t) => t.her_phrase)).not.toContain('garmi');
    expect(brief.summary_en).not.toContain('garmi');
  });

  it('keeps an earlier brief when she adds later', () => {
    const first = buildBrief(intakeOf(SUNITA), 'apt-sunita');
    const later = emptyIntake('hi', first);
    later.utterances.push('koi allergy nahi hai');
    const brief = buildBrief(later, 'apt-sunita');
    expect(brief.summary_patient.startsWith(first.summary_patient)).toBe(true);
    expect(status(brief, 'C2')).toBe('covered');
    expect(status(brief, 'B9')).toBe('covered');
  });
});

describe('machine', () => {
  function run(state: MachineState, events: Event[]) {
    let s = state;
    const effects: Effect[] = [];
    for (const ev of events) {
      const r = step(s, ev);
      s = r.state;
      effects.push(...r.effects);
    }
    return { state: s, effects };
  }
  const says = (effects: Effect[]) => effects.filter((e) => e.type === 'say').map((e) => (e as { key: string }).key);

  const START: Event[] = [{ type: 'tap' }, { type: 'status', status: { status: 'none' } }, { type: 'utterance', text: 'haan' }];
  const heard = (text: string): Event => ({ type: 'utterance', text });
  const quiet: Event = { type: 'silence', seconds: 4 };
  const opened = () => run(initialState('hi', 'a'), START).state;

  it('pauses when someone is greeted, and keeps none of those words', () => {
    for (const text of ['namaste', 'अरे नमस्ते आंटी जी आप कब आईं', 'accha namaskar bhaiya', 'வணக்கம்']) {
      const before = run(opened(), [heard(SUNITA)]).state;
      const r = step(before, heard(text));
      expect(r.state.paused, text).toBe(true);
      expect(r.effects).toEqual([{ type: 'stop' }]);
      expect(r.state.data.utterances).toEqual(before.data.utterances);
    }
  });

  it('never sends on a greeting at the read-back', () => {
    const readback = run(opened(), [heard(SUNITA), heard('bas'), heard('bas'), heard('bas')]).state;
    const r = step(readback, heard('haan namaste'));
    expect(r.state.paused).toBe(true);
    expect(r.effects.some((e) => e.type === 'approve')).toBe(false);
  });

  it('lets her greet the app back at the start', () => {
    const greeting = run(initialState('hi', 'a'), [START[0], START[1]]).state;
    expect(step(greeting, heard('namaste')).state.paused).toBe(false);
  });

  it('stays silent through pauses in the open answer', () => {
    const r = run(opened(), [heard('teen hafte se neeche safed paani aa raha hai'), heard('bahut khujli bhi hai')]);
    expect(says(r.effects)).toEqual([]);
    expect(r.state.phase).toBe('open');
    expect(r.effects.at(-1)).toEqual({ type: 'listen', mode: 'normal', fresh: true, quietAfter: 4 });
    expect(r.state.data.utterances).toEqual(['teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai']);
  });

  it('asks "anything else" once after quiet, then starts the follow-ups', () => {
    const more = run(opened(), [heard(SUNITA), quiet]);
    expect(says(more.effects)).toEqual(['anything_else']);
    const next = run(more.state, [{ type: 'silence', seconds: 6 }]);
    expect(says(next.effects)).toEqual(['followup']);
    const added = run(more.state, [heard('peshab mein jalan bhi hai'), quiet]);
    expect(says(added.effects)).toEqual(['followup']);
  });

  it('goes straight to the follow-ups on "bas"', () => {
    expect(says(run(opened(), [heard(SUNITA), heard('bas')]).effects)).toEqual(['followup']);
  });

  it('keeps listening when a story starts at the greeting', () => {
    const r = run(initialState('hi', 'a'), [START[0], START[1], heard(SUNITA)]);
    expect(says(r.effects)).toEqual(['greeting']);
    expect(r.state.phase).toBe('open');
    expect(says(step(r.state, quiet).effects)).toEqual(['anything_else']);
  });

  it('asks one follow-up, then "anything more"', () => {
    const first = run(opened(), [heard(SUNITA), heard('bas')]).state;
    const answering = run(first, [heard('paani peela sa hai')]);
    expect(says(answering.effects)).toEqual([]);
    expect(says(step(answering.state, quiet).effects)).toEqual(['regather']);
    expect(says(step(first, heard('nahi')).effects)).toEqual(['regather']);
    expect(says(step(first, heard('bas')).effects)).toEqual(['regather']);
  });

  it('keeps a short answer that ends in "nahi"', () => {
    const first = run(opened(), [heard(SUNITA), heard('bas')]).state;
    const r = step(first, heard('bukhar nahi'));
    expect(r.state.data.utterances.at(-1)).toBe('bukhar nahi');
    expect(says(r.effects)).toEqual([]);
  });

  it('offers "anything more" only once', () => {
    const regather = run(opened(), [heard(SUNITA), heard('bas'), heard('bas')]).state;
    const r = run(regather, [heard('peshab mein jalan bhi hai'), quiet]);
    expect(says(r.effects)).toEqual(['summary_intro', 'summary', 'summary_outro']);
  });

  it('repeats "anything else", not the opening question, once she has started', () => {
    const r = run(opened(), [heard(SUNITA)]);
    expect(says(step(r.state, heard('dobara')).effects)).toEqual(['anything_else']);
    const resumed = run(r.state, [{ type: 'tap' }, { type: 'tap' }]);
    expect(says(resumed.effects)).toEqual(['resume', 'anything_else']);
    expect(says(step(resumed.state, quiet).effects)).toEqual(['followup']);
  });

  it('runs scenario A by typing, ending in one approve call', () => {
    const { state, effects } = run(initialState('hi', 'apt-sunita'), [
      ...START,
      heard(SUNITA),
      heard('bas'),
      heard('badh raha hai, ghar ka nuskha kiya tha, aur paani peela sa hai'),
      quiet,
      heard('soch leti hoon'),
      { type: 'silence', seconds: 120 },
      heard('peshab mein jalan bhi hoti hai aur pati ko bhi khujli hai'),
      quiet,
      heard('nahi'),
      heard('pati wali baat mat bhejo'),
      heard('haan'),
    ]);
    expect(says(effects)).toEqual([
      'greeting', 'open_question', 'followup', 'regather', 'think_check',
      'summary_intro', 'summary', 'summary_outro', 'what_change', 'summary_intro', 'summary', 'summary_outro',
    ]);
    const approve = effects.find((e) => e.type === 'approve');
    expect(approve && approve.type === 'approve' && status(approve.brief, 'S1')).toBe('removed');
    expect(state.phase).toBe('sending');
    const done = step(state, { type: 'approved', ok: true });
    expect(says(done.effects)).toEqual(['sent']);
    expect(done.state.data.utterances).toEqual([]); // transcript cleared
  });

  it('speaks the urgent line before the summary (scenario F)', () => {
    const { effects } = run(initialState('hi', 'a'), [
      ...START,
      heard('bahut zyada khoon aa raha hai aur chakkar aate hain'),
      heard('bas'), heard('bas'), heard('bas'),
    ]);
    const keys = says(effects);
    expect(keys.indexOf('urgent')).toBeGreaterThan(-1);
    expect(keys.indexOf('urgent')).toBeLessThan(keys.indexOf('summary'));
  });

  it('marks which lines may be interrupted', () => {
    const { effects } = run(initialState('hi', 'a'), [
      ...START,
      heard('bahut zyada khoon aa raha hai aur chakkar aate hain'), heard('bas'), heard('bas'), heard('bas'),
    ]);
    const flags = new Map(effects.flatMap((e) => (e.type === 'say' ? [[e.key, e.interruptible] as const] : [])));
    for (const key of ['greeting', 'urgent', 'summary_outro']) expect(flags.get(key)).toBe(false);
    for (const key of ['open_question', 'followup', 'regather', 'summary']) expect(flags.get(key)).toBe(true);
  });

  it('does not send on a "haan" that cut into the summary', () => {
    const readback = run(opened(), [heard(SUNITA), heard('bas'), heard('bas'), heard('bas')]).state;
    expect(readback.phase).toBe('readback');
    const cut = step(readback, { type: 'utterance', text: 'haan', interrupted: true });
    expect(cut.effects.some((e) => e.type === 'approve')).toBe(false);
    expect(says(cut.effects)).toEqual(['summary_outro']);
    expect(step(cut.state, heard('haan')).effects.some((e) => e.type === 'approve')).toBe(true);
  });

  it('does not send on a "haan" that cut into "what should I change?"', () => {
    const edit = run(opened(), [heard(SUNITA), heard('bas'), heard('bas'), heard('bas'), heard('nahi')]).state;
    expect(edit.phase).toBe('edit');
    const cut = step(edit, { type: 'utterance', text: 'haan', interrupted: true });
    expect(cut.effects.some((e) => e.type === 'approve')).toBe(false);
    expect(says(cut.effects)).toEqual(['summary_outro']);
  });

  it('pauses on a second voice and resumes with the last question (scenario D)', () => {
    let r = run(initialState('hi', 'a'), START);
    r = run(r.state, [{ type: 'secondVoice' }]);
    expect(r.state.paused).toBe(true);
    expect(r.effects).toEqual([{ type: 'stop' }]);
    expect(step(r.state, { type: 'utterance', text: 'husband talking' }).effects).toEqual([]);
    const resumed = step(r.state, { type: 'tap' });
    expect(says(resumed.effects)).toEqual(['resume', 'open_question']);
  });

  it('handles voice commands and silence timers', () => {
    const state = opened();
    expect(says(step(state, heard('dobara')).effects)).toEqual(['open_question']);
    expect(step(state, heard('ruko')).state.paused).toBe(true);
    expect(says(step(state, heard('band karo')).effects)).toEqual(['discarded']);
    expect(says(step(state, { type: 'silence', seconds: 8 }).effects)).toEqual(['silence_8']);
    expect(says(step(state, { type: 'silence', seconds: 20 }).effects)).toEqual(['silence_20']);
    expect(step(state, { type: 'silence', seconds: 45 }).state.paused).toBe(true);
  });

  it('sends nothing after three unchanged "nahi" rounds', () => {
    const { effects } = run(initialState('hi', 'a'), [
      ...START,
      heard(SUNITA), heard('bas'), heard('bas'), heard('bas'),
      // Each round: "nahi" at read-back, then an edit that changes nothing.
      ...Array.from({ length: 3 }, () => [heard('nahi'), heard('kuch nahi')]).flat(),
    ]);
    expect(says(effects)).toContain('not_sent');
    expect(effects.some((e) => e.type === 'approve')).toBe(false);
  });

  it('withdraws or adds later before unlock (scenario H)', () => {
    const prior = buildBrief(intakeOf(SUNITA), 'a');
    const base = run(initialState('hi', 'a'), [{ type: 'tap' }, { type: 'status', status: { status: 'locked', brief: prior } }]);
    expect(says(base.effects)).toEqual(['post_menu']);
    const w = run(base.state, [heard('wapas lo'), { type: 'withdrawn', ok: true }]);
    expect(w.effects.some((e) => e.type === 'withdraw')).toBe(true);
    expect(says(w.effects)).toEqual(['withdrawn']);
    const add = step(base.state, heard('kuch aur batana hai'));
    expect(says(add.effects)).toEqual(['followup']);
    const locked = run(initialState('hi', 'a'), [{ type: 'tap' }, { type: 'status', status: { status: 'unlocked' } }]);
    expect(says(locked.effects)).toEqual(['locked_out']);
  });
});

describe('second languages', () => {
  it('builds a Tamil summary and a Tamil follow-up from Tamil words', () => {
    const d = emptyIntake('ta');
    d.utterances.push('மூன்று வாரம் வெள்ளைப்படுதல் அரிப்பு இருக்கு');
    const brief = buildBrief(d, 'a');
    expect(brief.terms.map((t) => t.clinical_term)).toEqual(['vaginal discharge', 'itching']);
    expect(brief.summary_patient).toContain('வெள்ளைப்படுதல்');
    expect(brief.summary_patient).toContain('3 வாரம்');
    expect(brief.language_spoken).toBe('Tamil');
    const followUp = buildFollowUp(brief.coverage, 'ta', []);
    expect(followUp!.text).toContain('நீங்கள் விரும்பினால்');
  });

  it('builds Bengali and Marathi summaries', () => {
    const bn = emptyIntake('bn');
    bn.utterances.push('তিন সপ্তাহ ধরে সাদা স্রাব আর চুলকানি');
    expect(buildBrief(bn, 'a').summary_patient).toContain('সাদা স্রাব');
    const mr = emptyIntake('mr');
    mr.utterances.push('दोन आठवडे पांढरे पाणी आणि खाज');
    expect(buildBrief(mr, 'a').summary_patient).toContain('पांढरे पाणी');
  });
});
