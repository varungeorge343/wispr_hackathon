// Dev A: pretends to be Exotel, to try the phone line with no phone. With the server running:
//   node --import tsx server/phone/simulate.ts
// Type a digit, * or # to press a key. Type a sentence (Hindi etc.) to "say" it. Sound plays through
// aplay when it is installed. Needs PHONE_STREAM_SECRET, PHONE_PATIENT_NUMBER and SARVAM_API_KEY in .env.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createSpeech } from '../routes/ai';
import { detectLanguage } from '../../engine/detectLang';
import { BYTES_PER_MS, RATE, stripWav } from './audio';

const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const secret = process.env.PHONE_STREAM_SECRET;
if (!secret) throw new Error('Set PHONE_STREAM_SECRET in .env');

const url = `ws://localhost:${process.env.PORT || 3000}/api/phone/stream`;
const ws = new WebSocket(url, { headers: { authorization: `Basic ${Buffer.from(`phone:${secret}`).toString('base64')}` } });
const speech = createSpeech();

const player = spawn('aplay', ['-q', '-t', 'raw', '-f', 'S16_LE', '-r', String(RATE), '-c', '1'], { stdio: ['pipe', 'ignore', 'ignore'] });
player.on('error', () => console.log('aplay is not installed: no sound'));
player.stdin.on('error', () => {});

let playedUntil = 0;
let marks: NodeJS.Timeout[] = [];
let outgoing = Buffer.alloc(0);
const FRAME = 100 * BYTES_PER_MS;
const send = (msg: object) => ws.readyState === ws.OPEN && ws.send(JSON.stringify({ stream_sid: 'sim', ...msg }));

ws.on('open', () => {
  send({ event: 'start', start: { stream_sid: 'sim', from: process.env.PHONE_PATIENT_NUMBER } });
  // A phone line never stops sending: silence between her sentences.
  setInterval(() => {
    const frame = Buffer.alloc(FRAME);
    outgoing.copy(frame);
    outgoing = outgoing.subarray(FRAME);
    send({ event: 'media', media: { payload: frame.toString('base64') } });
  }, 100);
  console.log('Connected. Keys: 0-9 * #. Anything else is spoken.');
});

ws.on('message', (data) => {
  const msg = JSON.parse(data.toString());
  if (msg.event === 'media') {
    const pcm = Buffer.from(msg.media.payload, 'base64');
    playedUntil = Math.max(playedUntil, Date.now()) + pcm.length / BYTES_PER_MS;
    player.stdin.write(pcm);
  } else if (msg.event === 'mark') {
    marks.push(setTimeout(() => send({ event: 'mark', mark: msg.mark }), Math.max(0, playedUntil - Date.now())));
  } else if (msg.event === 'clear') {
    marks.forEach(clearTimeout);
    marks = [];
    playedUntil = 0;
  }
});

ws.on('close', () => {
  console.log('The line closed.');
  process.exit(0);
});
ws.on('error', (e) => console.log(`Could not connect: ${e.message}`));

createInterface({ input: process.stdin }).on('line', async (line) => {
  const text = line.trim();
  if (!text) return;
  if (/^[0-9*#]$/.test(text)) return send({ event: 'dtmf', dtmf: { digit: text } });
  const r = await speech.speak({ text, lang: detectLanguage(text, 'hi') }, process.env, undefined, { codec: 'linear16', rate: RATE });
  if (r.audio) outgoing = Buffer.concat([outgoing, stripWav(r.audio)]);
  else console.log('Could not make her voice: check SARVAM_API_KEY');
});
