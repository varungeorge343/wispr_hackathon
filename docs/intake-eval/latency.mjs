// Local computation only. Fixed seed story length, warm-up discarded, no network or microphone.
import { performance } from 'node:perf_hooks';
import { initialState, step } from '../../engine/machine.ts';
import { buildBrief } from '../../engine/summary.ts';
import { createExtractor } from '../../server/routes/ai.ts';
import { createUnderstand } from '../../server/understand.ts';
const events = ['haan','bas','bas','bas','haan'];
function simulate(story) {
  let state = initialState('hi','apt-sunita');
  for (const event of [{type:'tap'},{type:'status',status:{status:'none'}},...[events[0],story,...events.slice(1)].map(text=>({type:'utterance',text}))]) {
    state = step(state,event).state;
  }
  return buildBrief(state.data,'apt-sunita');
}
const make = n => 'mujhe khujli hai. '.repeat(Math.ceil(n/18)).slice(0,n).padEnd(n,' ');
for (const chars of [60,600,2000]) {
  const story=make(chars);
  for (let i=0;i<5;i++) simulate(story);
  const samples=[];
  for (let i=0;i<50;i++) {
    const start=performance.now();
    simulate(story);
    samples.push(performance.now()-start);
  }
  samples.sort((a,b)=>a-b);
  console.log(JSON.stringify({chars,n:samples.length,p50ms:+samples[24].toFixed(2),p95ms:+samples[47].toFixed(2),maxMs:+samples[49].toFixed(2)}));
}
// Check where the two AI operations decline to process a story, with a successful in-process provider.
const reply=async()=>Response.json({choices:[{message:{content:'{"symptoms":[],"slots":[],"flags":[],"covered":[],"modules":[]}'}}]});
const env={SARVAM_API_KEY:'synthetic-local-fixture'};
const understand=createUnderstand(reply), extract=createExtractor(reply);
for (const chars of [1999,2000,2001]) {
  const body={lang:'hi',utterances:[make(chars)]};
  console.log(JSON.stringify({chars,understand:(await understand(body,env)).code,extract:(await extract(body,env)).code}));
}
