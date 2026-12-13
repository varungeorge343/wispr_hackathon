// Run from the repository root after npm run build. Use an existing Playwright installation.
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import demo from '../../server/routes/demo.ts';
import intake from '../../server/routes/intake.ts';
import doctor from '../../server/routes/doctor.ts';
import script from '../../engine/script.json' with { type: 'json' };

const { chromium } = await import(process.env.EVAL_PLAYWRIGHT || 'playwright-core');
const app = express();
app.use(express.json());
app.use('/api/demo', demo);
app.use('/api/intake', intake);
app.use('/api/doctor', doctor);
app.get('/api/ai/capabilities', (_, res) => res.json({ mode: 'zero-key' }));
app.use(express.static('dist/web'));
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.EVAL_CHROME || undefined, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  for (const [lang, location, yes, story, consent] of [
    ['hi', 'UP', 'haan', 'मुझे नहीं, मेरी बहन को तेज बुखार है। मुझे सिर्फ खुजली है।', 'akeli hoon'],
    ['ta', 'TN', 'ஆம்', 'எனக்கு மூன்று நாட்களாக அதிக காய்ச்சல் உள்ளது.', 'ஆம்'],
    ['bn', 'WB', 'হ্যাঁ', 'তিন দিন ধরে প্রস্রাব করার সময় জ্বালা করছে।', 'হ্যাঁ'],
    ['mr', 'MH', 'हो', 'मला दोन दिवसांपासून पोटात दुखत आहे.', 'हो'],
  ]) {
    const context = await browser.newContext();
    try {
      const id = randomUUID().replaceAll('-', '');
      const headers = { 'x-demo-session': id, 'Content-Type': 'application/json' };
      const demoState = (value) => fetch(base + '/api/demo/state', { method: 'POST', headers, body: JSON.stringify(value) });
      if (!(await demoState({ location_state: location })).ok) throw Error('Demo location setup failed');
      await context.addInitScript((id) => {
        localStorage.setItem('intake-demo-session', id);
        const voices = ['hi-IN','ta-IN','bn-IN','mr-IN'].map(lang => ({ name:lang, lang }));
        window.lines = [];
        window.timings = [];
        window.addEventListener('intake-timing', e => window.timings.push(e.detail));
        window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
        Object.defineProperty(window, 'speechSynthesis', { value: {
          getVoices: () => voices, cancel() {}, addEventListener() {}, removeEventListener() {},
          speak(u) { window.lines.push({ text: u.text, at: performance.now() }); setTimeout(() => u.onend?.(), 5); },
        } });
        let rec;
        window.webkitSpeechRecognition = window.SpeechRecognition = class {
          start() { rec = this; }
          stop() { rec = null; }
          abort() { this.stop(); }
        };
        window.feed = text => {
          if (!rec?.onresult) throw Error('Recognition not active');
          rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text, confidence: 1 }], { isFinal: true })] });
          return performance.now();
        };
        // Silent stream isolates recognition endpointing and the app's timers from fake-device noise.
        navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream;
      }, id);
      const page = await context.newPage();
      await page.goto(base + '/#patient');
      await page.locator('.mic').click();
      const ready = () => page.locator('.mic--listening').waitFor({ timeout: 20000 });
      const feed = async text => { await ready(); return page.evaluate(text => window.feed(text), text); };
      const line = async key => {
        const needle = script.lines[key][lang].split(/[?।.!]/)[0].trim();
        await page.waitForFunction(needle => window.lines.some(x => x.text.includes(needle)), needle, { timeout: 24000 });
        return page.evaluate(needle => window.lines.find(x => x.text.includes(needle)).at, needle);
      };
      await feed(yes);
      await line('open_question');
      const start = await feed(story);
      const first = await line('anything_else');
      const follow = await line('followup_intro');
      await feed('bas');
      await line('regather');
      await feed('bas');
      const consentQuestion = script.lines.summary_outro[lang].split(/[?।.!]/).map(x => x.trim()).filter(Boolean).at(-1);
      await page.waitForFunction(needle => window.lines.some(x => x.text.includes(needle)), consentQuestion);
      const read = () => fetch(base + '/api/doctor/brief/apt-sunita', { headers });
      let posts = 0;
      page.on('request', r => { if (/\/api\/intake\/(approve|add|book)$/.test(r.url())) posts++; });
      let beforeClearYes;
      if (lang === 'hi') {
        const count = await page.evaluate(() => window.lines.length);
        await feed(consent);
        await page.waitForFunction(({count, needle}) => window.lines.slice(count).some(x => x.text.includes(needle)), {count, needle: consentQuestion});
        await ready();
        await demoState({ now: '2026-11-30T16:21:00+05:30' });
        beforeClearYes = (await read()).status;
        assert.equal(beforeClearYes, 404);
        assert.equal(posts, 0);
        await demoState({ now: '2026-11-30T16:10:00+05:30' });
      }
      const approved = page.waitForResponse(r => r.url().endsWith('/api/intake/approve'), { timeout: 12000 });
      await feed(yes);
      const approvedStatus = (await approved).status();
      const locked = (await read()).status;
      await demoState({ now: '2026-11-30T16:21:00+05:30' });
      const unlocked = await read();
      const brief = await unlocked.json();
      assert.equal(approvedStatus, 200);
      assert.equal(unlocked.status, 200);
      if (lang === 'hi') { assert.equal(brief.urgent_flag, false); assert.doesNotMatch(brief.summary_en, /fever/i); }
      if (lang === 'ta') { assert.match(brief.summary_en, /high fever/i); assert.match(brief.urgent_reason, /high fever/); }
      if (lang === 'bn') assert.match(brief.summary_en, /passing urine/i);
      console.log(JSON.stringify({ lang, beforeClearYes, timings: await page.evaluate(() => window.timings), story, consent, approvedStatus, locked, unlocked: unlocked.status, summary: brief.summary_en, urgent: brief.urgent_flag, firstPromptMs: Math.round(first-start), followUpMs: Math.round(follow-start), spoken: await page.evaluate(() => window.lines.map(x=>x.text)) }));
    } finally { await context.close(); }
  }
} finally { await browser?.close(); server.close(); }
