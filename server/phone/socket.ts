// Dev A: where Exotel's Voicebot applet connects. Off unless PHONE_STREAM_SECRET is set.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import { createExtractor, createSpeech } from '../routes/ai';
import { createIntent } from '../intent';
import { createTranslator } from '../lines';
import { store } from '../store';
import { createUnderstand } from '../understand';
import { createCall, type CallDeps } from './session';

export const PATH = '/api/phone/stream';

/** The password of the wss URL, which Exotel sends as Basic auth. */
export function allowed(header: string | undefined, secret: string | undefined): boolean {
  if (!secret?.trim() || !header?.startsWith('Basic ')) return false;
  const pair = Buffer.from(header.slice(6), 'base64').toString('utf8');
  const hash = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(hash(pair.slice(pair.indexOf(':') + 1)), hash(secret.trim()));
}

export function attachPhone(server: Server, env: CallDeps['env'] = process.env, deps?: Partial<CallDeps>) {
  // The phone has its own speech service, so calls and the web app do not share one daily cap.
  const shared: CallDeps = { store, speech: createSpeech(), extract: createExtractor(), understand: createUnderstand(), translate: createTranslator(), classify: createIntent(), env, cache: new Map(), held: new Map(), ...deps };
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    const path = req.url?.split('?')[0];
    if (path !== PATH || !allowed(req.headers.authorization, env.PHONE_STREAM_SECRET)) {
      socket.end(`HTTP/1.1 ${path === PATH ? '401 Unauthorized' : '404 Not Found'}\r\nConnection: close\r\n\r\n`);
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      console.log('Phone call connected');
      const call = createCall({ send: (data) => ws.readyState === ws.OPEN && ws.send(data), close: () => ws.close() }, shared);
      ws.on('message', (data) => call.message(data.toString()));
      ws.on('error', () => {});
      ws.on('close', () => {
        call.close();
        console.log('Phone call ended');
      });
    });
  });
  return wss;
}
