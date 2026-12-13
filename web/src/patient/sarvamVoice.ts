// Dev A: Sarvam's listening (Saaras) and voice (Bulbul), used only when the server has a key. Her turn
// is recorded in page memory, sent once through our server and dropped. Every failure returns null, so
// the browser's own speech takes over.
/** Any language Sarvam can hear, by its short code. */
type Lang = string;
import { api } from '../demoSession';

const TIMEOUT_MS = 6000;
/** The listening service takes at most 30 seconds, so a longer turn is recorded in pieces. */
const PIECE_MS = 28_000;
/** Older pieces of a very long turn (mostly silence) are let go. */
const KEPT_PIECES = 3;

/** One turn of hers being recorded. */
export class Clip {
  private pieces: Promise<Blob>[] = [];
  private recorder?: MediaRecorder;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private stream: MediaStream) {
    this.begin();
  }

  private begin() {
    const recorder = new MediaRecorder(this.stream);
    const chunks: Blob[] = [];
    this.pieces.push(
      new Promise((resolve) => {
        recorder.ondataavailable = (e) => chunks.push(e.data);
        recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
      }),
    );
    if (this.pieces.length > KEPT_PIECES) this.pieces.shift();
    recorder.start();
    this.recorder = recorder;
    this.timer = setTimeout(() => {
      recorder.stop();
      this.begin();
    }, PIECE_MS);
  }

  /** Stops recording and hands over what was heard. */
  finish(): Promise<Blob[]> {
    clearTimeout(this.timer);
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    return Promise.all(this.pieces);
  }

  /** Throws the recording away: nothing is sent. */
  discard() {
    void this.finish();
    this.pieces = [];
  }
}

export interface Heard {
  text: string;
  lang?: Lang;
}

export async function transcribe(pieces: Blob[], lang: Lang | 'auto'): Promise<Heard | null> {
  try {
    let text = '';
    let heard: Lang | undefined;
    for (const piece of pieces) {
      const res = await api(`/api/ai/stt?lang=${lang}`, {
        method: 'POST',
        headers: { 'Content-Type': piece.type.split(';')[0] || 'audio/webm' },
        body: piece,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const reply = (await res.json()) as { text: string; lang: Lang | null };
      text = `${text} ${reply.text}`.trim();
      heard ??= reply.lang ?? undefined;
    }
    return text ? { text, lang: heard } : null;
  } catch {
    return null;
  }
}

export async function fetchSpeech(text: string, lang: Lang, cancel: AbortSignal): Promise<Blob | null> {
  try {
    const res = await api('/api/ai/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, lang }),
      signal: AbortSignal.any([cancel, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    return res.ok ? await res.blob() : null;
  } catch {
    return null;
  }
}
