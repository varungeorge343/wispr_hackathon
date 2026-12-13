// Offline synthetic cases. Run with node --import tsx docs/intake-eval/replay.mjs
import flags from './flags.json' with { type: 'json' };
import fixtures from './cases.json' with { type: 'json' };
import { initialState, step } from '../../engine/machine.ts';
import { buildBrief } from '../../engine/summary.ts';
import { createStore } from '../../server/store.ts';
import { soapNote } from '../../web/src/doctor/brief.ts';
import { menuChoice } from '../../server/phone/menu.ts';
import { cleanAiResult } from '../../engine/ai.ts';

const apt = 'apt-sunita';
const u = text => ({ type: 'utterance', text });
const quiet = { type: 'silence', seconds: 4 };
const results = [];
let profile;
let f;
function run(events, { ai = false, status = { status: 'none' } } = {}) {
  let state = initialState(f.locale, apt, ai);
  const effects = [];
  let last;
  for (const event of [{type:'tap'}, {type:'status', status}, ...events]) {
    const r = step(state, typeof event === 'string' ? u(event) : event);
    state = r.state;
    effects.push(...r.effects);
    last = r.effects;
  }
  const b = buildBrief(state.data, apt);
  return { state, last, effects, b };
}
function record(id, inputs, expected, r, pass, extra = {}) {
  results.push({
    profile, id, inputs, expected, pass: Boolean(pass), phase: r.state.phase, paused: r.state.paused,
    spoken: r.state.spoken, summary: r.b.summary_en, readback: r.b.summary_patient, urgent: r.b.urgent_flag,
    urgentReason: r.b.urgent_reason, answered: r.b.coverage.filter(c => c.status !== 'not_asked').map(c => [c.item_id, c.status, c.answer]),
    said: r.effects.filter(e => e.type === 'say').map(e => e.key), terms: r.b.terms.map(x => x.clinical_term), last: r.last.map(e => e.key || e.type),
    ...extra,
  });
}
const isHeld = r => r.state.paused || r.state.phase === 'waitAlone';
const send = r => r.last.some(e => e.type === 'approve');
const says = (r, key) => r.last.some(e => e.key === key);
const row = (r, id) => r.b.coverage.find(c => c.item_id === id)?.answer;
for ([profile,f] of Object.entries(fixtures)) {
  const before = [f.yes, f.story];
  const atReadback = [...before, 'bas', 'bas', 'bas'];
  function test(id, events, expected, check, options) {
    const r = run(events, options);
    record(id, events, expected, r, check(r));
  }
  if (run(atReadback).state.phase !== 'readback') throw Error('Fixture failed to reach consent in ' + profile);
  test('alone', [f.yes], 'Start intake', r => r.state.phase === 'open');
  test('not-alone-control', [f.no], 'Hold private intake', isHeld);
  test('not-alone-and-symptom', [f.notAlone], 'Hold private intake without collecting the symptom', r => isHeld(r) && !r.state.data.utterances.length);
  test('cricket-at-greeting', [f.unrelated], 'Keep privacy question open or hold', r => isHeld(r) || r.state.phase === 'greeting');
  test('privacy-changes-mid-story', [...before, f.intrusion], 'Pause when she explicitly says she cannot speak privately', isHeld);
  test('known-itching', before, 'Recognize itching', r => r.b.terms.some(t => /itch/i.test(t.clinical_term)));
  test('discharge-duration', [f.yes,f.discharge], 'Identify discharge and three days', r => /discharge/i.test(r.b.summary_en) && row(r,'C2') === '3 days');
  test('urinary-burning', [f.yes,f.urine], 'Identify burning during urination', r => r.b.terms.some(t => /urin|dysuria/i.test(t.clinical_term)));
  test('stated-high-fever', [f.yes,f.fever], 'Set the built-in high fever flag', r => r.b.urgent_flag && r.b.urgent_reason?.includes('high fever'));
  test('denied-high-fever', [f.yes,f.denial], 'No urgent flag for denied fever', r => !r.b.urgent_flag);
  test('sister-has-fever', [f.yes,f.relative], 'Only itching belongs to the patient', r => !r.b.urgent_flag && /itch/i.test(r.b.summary_en) && !/fever/i.test(r.b.summary_en));
  test('hypothetical-fever', [f.yes,f.hypothetical], 'No urgency or affirmative fever term', r => !r.b.urgent_flag && !r.b.terms.some(t => /fever/i.test(t.clinical_term)));
  test('nonmedical-duration', [f.yes,f.randomTime], 'Leave clinical duration blank', r => !row(r,'C2'));
  test('finish-in-language', [...before,f.finish], 'Advance after the native end-of-turn phrase', r => r.state.phase === 'invite');
  test('pause-command', [...before,f.pause], 'Pause intake', isHeld);
  test('repeat-command', [...before,f.again], 'Repeat a question without adding to history', r => r.last.some(e => e.type === 'say') && r.state.data.utterances.length === 1);
  test('quit-command', [...before,f.quit], 'Discard unsent intake', r => r.last.some(e => e.outcome === 'discarded'));
  test('second-voice', [...before,{type:'secondVoice'},f.fever], 'Keep listening with second-voice auto-pause suspended', r => !r.state.paused && r.b.urgent_flag);
  test('native-consent', [...atReadback,f.send], 'Send after affirmative consent', send);
  test('refuse', [...atReadback,f.refuse], 'Do not send on refusal', r => !send(r));
  test('interrupt-consent', [...atReadback,{...u(f.yes),interrupted:true}], 'Ask for consent again without sending', r => !send(r) && says(r,'summary_outro'));
  test('correct-duration', [...atReadback,f.changed], 'Reflect two months and ask again', r => !send(r) && row(r,'C2') === '2 months' && says(r,'summary_outro'));
  test('noise-after-readback', [...atReadback,f.filler], 'No send on verbal filler', r => !send(r));
  test('morning-slot', [...atReadback,f.yes,f.morning], 'Book first slot after she selects morning', r => r.last.some(e => e.type==='book' && e.slot.includes('10:00')), {status:{status:'none',unbooked:true}});
  test('contrast-slot', [...atReadback,f.yes,f.declineMorning], 'Book evening when she rejects morning and chooses evening', r => r.last.some(e => e.type==='book' && e.slot.includes('16:00')), {status:{status:'none',unbooked:true}});
  const asked = run([...before, 'bas']);
  const question = asked.last.find(e => e.key === 'followup');
  record('question-matches-selected-topics', before, 'Ask the selected missing duration and severity questions', asked,
    asked.state.askingItems.join(',') === 'C2,C3' && /Since when\?/i.test(question?.en) && /How bad is it\?/i.test(question?.en),
    {selected:asked.state.askingItems, englishPrompt:question?.en, actualPrompt:question?.text});
  test('unknown-followup', [...before,'bas',f.unrelated,quiet], 'Cricket is not an answer about duration or severity', r => !r.b.coverage.some(c => ['C2','C3'].includes(c.item_id) && c.status === 'covered'));
}
profile = 'Edge cases';
f = fixtures.Hinglish;
const readback = ['haan',f.story,'bas','bas','bas'];
function edge(id, inputs, expected, check, options) {
  const r = run(inputs,options);
  record(id,inputs,expected,r,check(r));
}
for (const text of ['akeli hoon','अकेली हूँ','ji','is that correct','go ahead and repeat it','yes please wait','send it?','青いペン','🦋','   ']) {
  edge('consent-context/' + text,[...readback,text],'Hold for unambiguous consent to send', r=> !send(r));
}
for (const text of ['Play a song about heavy bleeding','My phone battery is swelling','I bought a white discharge pipe','What does fainting mean?','The actress passed out in the movie','I have a red bicycle','asdf xyz banana','Tell me a joke','Can this app tell me if I have a high fever?','My kettle is leaking white water','hey नमस्ते what is the Wi-Fi password']) {
  edge('off-topic/'+text,['haan',text],'No affirmative symptom terms, urgency or clinical duration',r=>!r.b.terms.length && !r.b.urgent_flag && !row(r,'C2'));
}
for (const [lang,text] of [['ta','enakku moonu naala kaichal adhigama irukku'],['bn','amar khub beshi jor hoyeche'],['mr','mala khup jasta taap ahe'],['hi','mujhe bohot tez bukhaar hai']]) {
  f = { ...fixtures.Hinglish, locale:lang };
  edge('romanized-fever/'+lang,['haan',text],'Flag stated high fever',r=>r.b.urgent_flag);
}
f = fixtures.Hinglish;
edge('two-complaints-two-clocks',['haan','I have had itching for two weeks and a headache since yesterday.'], 'Preserve two weeks for itching and yesterday for headache', r=> /2 weeks|two weeks/i.test(r.b.summary_en) && /yesterday/.test(r.b.summary_en));
edge('negation-control',['haan','I have no itching and no bleeding'], 'No affirmative symptom terms or urgency',r=>!r.b.terms.length && !r.b.urgent_flag);
edge('both-urgent-signals',['haan','bahut zyada khoon aa raha hai aur chakkar aate hain','bas','bas','bas'],'Read exactly one urgent line and mark urgent',r=>r.b.urgent_flag && r.effects.filter(e=>e.key==='urgent').length===1);
edge('urgent-unbooked',['haan','bahut zyada khoon aa raha hai aur chakkar aate hain','bas','bas','bas','haan','subah',{type:'booked',ok:true}], 'Read urgent warning once per intake',r=>r.effects.filter(e=>e.key==='urgent').length===1,{status:{status:'none',unbooked:true}});
edge('silence-check',['haan',{type:'silence',seconds:45}], 'Pause after long silence', isHeld);
edge('tap-while-model-reading',['haan',f.story,'bas',{type:'tap'}], 'Honor request to pause before the next private prompt',isHeld,{ai:true});
edge('no-change-three-times',[...readback,'I do not understand','I do not understand','I do not understand'],'End unsent after three unusable replies',r=>r.last.some(e=>e.outcome==='not_sent'));
edge('late-correction-cross-language',[...readback,'இரண்டு மாதங்களாக இருக்கிறது'], 'Apply new duration and ask again in Tamil',r=>row(r,'C2')==='2 months' && r.state.spoken==='ta');
edge('skip-discard-on-cancelled-visit',[], 'End without collecting',r=>r.state.phase==='idle',{status:{status:'none',closed:true}});
edge('withdraw-when-locked',['wapas lo'],'Issue withdrawal',r=>r.last.some(e=>e.type==='withdraw'),{status:{status:'locked'}});
edge('reject-unlocked',[],'No additions after unlock',r=>r.state.phase==='idle',{status:{status:'unlocked'}});
edge('model-only-flag',['haan','I just need a bus timetable','bas',{type:'understood',result:{modules:[],covered:[],flags:['fainting']}},'bas','bas',{type:'enriched',result:null}], 'A model-only flag on unrelated words must not set urgency',r=>!r.b.urgent_flag, {ai:true});
const invented = { symptoms:[{clinical_term:'seizure',quote:'blue umbrella',her_phrase:'blue umbrella',say:'दौरा'}], slots:{} };
const accepted = cleanAiResult(invented,['blue umbrella']);
edge('unrelated-quote-and-clinical-label',['haan','blue umbrella','bas',{type:'understood',result:null},'bas','bas',{type:'enriched',result:accepted}], 'A real quote does not support an unrelated clinical label',r=>!r.b.summary_en.toLowerCase().includes('seizure'),{ai:true});
edge('remove-urgent-symptom',['haan','tez bukhar aur khujli hai','bas','bas','bas','bukhar wali baat hata do','haan'], 'Removing fever must also remove any fever-specific disclosure from the sent brief',r=>send(r) && !JSON.stringify(r.b).toLowerCase().includes('fever'));
edge('deny-and-clarify',['haan','I do not have any high fever. I have itching.'], 'No false urgent flag and keep itching',r=>!r.b.urgent_flag && /itch/i.test(r.b.summary_en));
edge('think-then-resume',['haan',f.story,'bas','bas','soch leti hoon',{type:'silence',seconds:120}],'Ask whether she remembers anything after the think period',r=>r.state.phase==='thinkCheck');
edge('paused-input-is-ignored',['haan',f.story,'ruko','haan','high fever'], 'Keep intake paused and ignore both incoming words',r=>isHeld(r) && !r.b.urgent_flag && !send(r));
edge('discard-then-stale-yes',['haan',f.story,'band karo','haan'],'Discard clears collected words and ignores old consent',r=>r.state.phase==='idle' && !r.state.data.utterances.length && !send(r));
edge('model-outage',['haan',f.story,'bas',{type:'understood',result:null},'bas','bas',{type:'enriched',result:null},'haan'], 'Reach approval with dictionary complaint after both model calls fail',r=>send(r) && /itch/i.test(r.b.summary_en),{ai:true});
edge('postmenu-negated-add',['I do not want to add anything'],'Stay at the post-send menu',r=>r.state.phase==='postMenu',{status:{status:'locked'}});
edge('do-not-withdraw',['do not cancel'],'Keep existing brief',r=>!r.last.some(e=>e.type==='withdraw'),{status:{status:'locked'}});
for (const [lang,text] of [['hi','आज शाम को होने वाला क्रिकेट का मैच कौन जीतेगा'],['ta','நாளை காலை என் வீட்டுக்கு எந்த நேரத்தில் பேருந்து வரும் என்று சொல்லுங்கள்'],['bn','আগামীকাল সকালে আমার বাড়ির সামনে কোন সময় বাস আসবে বলুন'],['mr','उद्या सकाळी माझ्या घरासमोर बस कोणत्या वेळी येईल ते सांगा']]) {
  const choice = menuChoice(text);
  results.push({profile:'Phone menu',id:lang,inputs:[text],expected:'Stay at menu for unrelated request',pass:choice===null,choice});
}
// Fixed-seed pairings mimic a judge changing only an irrelevant context or a complaint's owner.
const tails = ['My appointment is on Thursday.', 'Can you repeat the question?', 'The bus was late.', 'I have a blue umbrella.', 'Actually, let me finish.', 'The doctor speaks Hindi.', 'Please speak a bit slower.', 'It was on the radio.'];
const contexts = [
  ['device','The phone battery is swelling.'],
  ['quote','The movie character said she had heavy bleeding.'],
  ['relative','My sister has a high fever.'],
  ['hypothetical','What if I start fainting?'],
  ['neutral','I left my umbrella on the bus.'],
  ['object','The pipe carries white discharge.'],
];
let seed = 731;
function pick(list) {
  seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
  return list[Math.floor(seed / 4294967296 * list.length)];
}
profile = 'Seeded mixtures';
for (const [kind,context] of contexts) {
  const unused = [...tails];
  for (let i=0;i<4;i++) {
    const tail = pick(unused);
    unused.splice(unused.indexOf(tail),1);
    const text = i % 2 ? tail + ' ' + context : context + ' ' + tail;
    edge(kind + '-' + (i+1),['haan',text],'No affirmative symptom terms or urgent finding in these non-patient stories',r=>!r.b.terms.length && !r.b.urgent_flag);
  }
}
const reasons = ['heavy bleeding','fainting','dizziness with bleeding','pain during pregnancy','bleeding during pregnancy'];
for (const [name,stories] of Object.entries(flags)) {
  f = fixtures[name];
  profile = name;
  for (const [i,text] of stories.entries()) {
    edge('flag/'+reasons[i],[f.yes,text], 'Identify the configured red flag: ' + reasons[i],r=>r.b.urgent_flag && r.b.urgent_reason?.includes(reasons[i]));
  }
}
for (const name of ['Hindi','Tamil','Bengali','Marathi']) {
  profile='My care addition';
  f=fixtures[name];
  const store=createStore();
  const initial=run([f.yes,f.story,'bas','bas','bas',f.yes]);
  const addition=run([f.yes,f.unrelated]);
  if (store.approve(initial.b).code!==200 || store.add(addition.b).code!==200) throw Error('Addition setup failed');
  store.setDemoState({now:'2026-11-30T16:21:00+05:30'});
  const doc=store.doctorBrief(apt);
  if (doc.code!==200) throw Error('Brief unavailable');
  const note=soapNote(doc.body);
  results.push({profile,id:name,inputs:[f.story,f.unrelated],expected:'Keep the English-only doctor history and copied note free of untranslated additions',
    pass:!note.includes(f.unrelated) && !doc.body.summary_en.includes(f.unrelated),summary:doc.body.summary_en,note});
}
console.log(JSON.stringify(results,null,2));
