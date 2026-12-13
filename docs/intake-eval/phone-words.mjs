// New removal clarification on the telephone. Fixed synthetic speech only, held in memory.
import { createSpeech, aiCapabilities } from '../../server/routes/ai.ts';
import { stripWav, wav } from '../../server/phone/audio.ts';
import { initialState, step } from '../../engine/machine.ts';
import { buildBrief, emptyIntake } from '../../engine/summary.ts';
if (!process.argv.includes('--live') || aiCapabilities().mode !== 'ai') throw Error('Requires --live and a configured speech service');
const speech = createSpeech();
for (const [lang, story, target] of [
  ['hi', 'तेज बुखार और खुजली', 'बुखार वाली बात'],
  ['ta', 'அதிக காய்ச்சல் மேலும் அரிப்பு', 'அதிக காய்ச்சல் பற்றிய விஷயம்'],
  ['bn', 'প্রচণ্ড জ্বর আর চুলকানি', 'জ্বর'],
  ['mr', 'जास्त ताप आणि खाज', 'ताप'],
]) {
  const state = { ...initialState(lang, 'synthetic'), phase: 'edit', awaitingRemoval: true, data: { ...emptyIntake(lang), utterances: [story] } };
  const voice = await speech.speak({ text: target, lang }, process.env, undefined, { codec: 'linear16', rate: 8000 });
  const heard = voice.audio && await speech.transcribe(wav(stripWav(voice.audio)), 'audio/wav', lang);
  const r = step(state, { type: 'utterance', text: heard?.body?.text ?? '' });
  const b = buildBrief(r.state.data, 'synthetic');
  console.log(JSON.stringify({lang, tts: voice.code, stt: heard?.code, recognized: heard?.body?.text, resolved: !r.state.awaitingRemoval, retainedItch: /itch/i.test(b.summary_en), draftMentionsFever: /fever/i.test(b.summary_en)}));
}
