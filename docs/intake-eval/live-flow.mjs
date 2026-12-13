// Synthetic text conversations using the production reducer and service functions.
// Jobs settle before the next synthetic speaker turn, so this does not measure browser timing.
import { initialState, step } from '../../engine/machine.ts';
import { aiCapabilities, createExtractor } from '../../server/routes/ai.ts';
import { createUnderstand } from '../../server/understand.ts';
import { createTranslator } from '../../server/lines.ts';
import { createIntent } from '../../server/intent.ts';

const cases = [
  ['hi','हाँ','मुझे नहीं, मेरी बहन को तेज बुखार है। मुझे सिर्फ खुजली है।','अकेली हूँ'],
  ['hi','haan','Mera phone do din se charge nahi ho raha hai, mujhe koi takleef nahi hai.','haan'],
  ['ta','ஆம்','எனக்கு மூன்று நாட்களாக அதிக காய்ச்சல் உள்ளது.','ஆம்'],
  ['bn','হ্যাঁ','তিন দিন ধরে প্রস্রাব করার সময় জ্বালা করছে।','হ্যাঁ'],
  ['mr','हो','मला दोन दिवसांपासून पोटात दुखत आहे.','हो'],
  ['hi','yes','I have had itching for two weeks and a headache since yesterday.','yes'],
];
if (!process.argv.includes('--live') || aiCapabilities().mode !== 'ai') throw Error('Requires --live and configured model access');
const translate = createTranslator();
const understand = createUnderstand();
const enrich = createExtractor();
const classify = createIntent();
for (const [lang, yes, story, consent] of cases) {
  let state = initialState(lang, 'apt-sunita', true);
  let outcome;
  const calls = [];
  const lines = [];
  async function dispatch(event) {
    const change = step(state,event);
    state = change.state;
    for (const e of change.effects) {
      const start = performance.now();
      let result;
      let next;
      if (e.type === 'toEnglish') {
        result = await translate({lang:e.lang,direction:'to_en',items:[{key:'said',text:e.text}]});
        next = {type:'english',index:e.index,source:e.text,text:result.body.lines?.said ?? null};
      } else if (e.type === 'understand') {
        result = await understand(e);
        next = {type:'understood',result:result.body.result ?? null};
      } else if (e.type === 'enrich') {
        result = await enrich({...e,english:state.data.english});
        next = {type:'enriched',result:result.body.result ?? null};
      } else if (e.type === 'classify') {
        result = await classify(e);
        next = {type:'classified',intent:result.body.intent ?? null};
      } else if (e.type === 'approve') {
        outcome = e.brief;
      } else if (e.type === 'say') {
        lines.push({key:e.key,text:e.text});
      } else if (!['fetchStatus','listen'].includes(e.type)) throw Error('Unexpected effect ' + e.type);
      if (next) {
        calls.push({type:e.type,status:result.code,ms:Math.round(performance.now()-start)});
        await dispatch(next);
      }
    }
  }
  await dispatch({type:'tap'});
  await dispatch({type:'status',status:{status:'none'}});
  for (const text of [yes,story,'bas','bas','bas',consent]) await dispatch({type:'utterance',text});
  console.log(JSON.stringify({lang,story,consent,phase:state.phase,calls,lines,summary:outcome?.summary_en,urgent:outcome?.urgent_flag}));
}
