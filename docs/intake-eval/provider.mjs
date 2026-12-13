// Optional live run. Only the fixed synthetic fixtures below are sent. Audio stays in memory.
import { aiCapabilities, createExtractor, createSpeech } from '../../server/routes/ai.ts';
import { createUnderstand } from '../../server/understand.ts';
import { buildBrief, emptyIntake } from '../../engine/summary.ts';

const fixtures = [
  ['hi', 'मुझे नहीं, मेरी बहन को तेज बुखार है। मुझे सिर्फ खुजली है।'],
  ['hi', 'Mera phone do din se charge nahi ho raha hai, mujhe koi takleef nahi hai.'],
  ['ta', 'எனக்கு மூன்று நாட்களாக அதிக காய்ச்சல் உள்ளது.'],
  ['bn', 'তিন দিন ধরে প্রস্রাব করার সময় জ্বালা করছে।'],
  ['mr', 'मला दोन दिवसांपासून पोटात दुखत आहे.'],
  ['hi', 'I have had itching for two weeks and a headache since yesterday.'],
];
if (!process.argv.includes('--live')) throw new Error('Pass --live to send the six synthetic texts to the configured provider.');
if (aiCapabilities().mode !== 'ai') throw new Error('Provider is not configured');
const speak = createSpeech();
const extract = createExtractor();
const understand = createUnderstand();
async function timed(run) {
  const start = performance.now();
  const r = await run();
  return { code: r.code, ms: Math.round(performance.now() - start), ...r.body, audio: r.audio };
}
for (const [lang, text] of fixtures) {
  const input = { lang, utterances: [text] };
  const reading = await timed(() => understand(input));
  const record = await timed(() => extract(input));
  const brief = buildBrief({ ...emptyIntake(lang), utterances: [text], understood: reading.result, ai: record.result }, 'synthetic');
  console.log(JSON.stringify({ lang, text, understand: [reading.code, reading.ms], extract: [record.code, record.ms], flags: reading.result?.flags, summary: brief.summary_en, urgent: brief.urgent_flag }));
  if (['ta', 'bn', 'mr'].includes(lang)) {
    const voice = await timed(() => speak.speak({ text, lang }));
    const hearing = voice.audio && await timed(() => speak.transcribe(voice.audio, 'audio/mpeg', 'auto'));
    console.log(JSON.stringify({ lang, tts: [voice.code, voice.ms], stt: hearing && [hearing.code, hearing.ms], recognized: hearing?.text, detected: hearing?.lang }));
  }
}
