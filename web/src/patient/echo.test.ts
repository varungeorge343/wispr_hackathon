import { describe, expect, it } from 'vitest';
import { isHerSpeech, stripEcho } from './echo';

const QUESTION = 'आप चाहें तो ही बताइए, कुछ भी छोड़ सकती हैं। यह बढ़ रहा है या कम हो रहा है?';

describe('telling her voice from the app hearing itself', () => {
  it('ignores the app’s own words, whole or in part', () => {
    expect(isHerSpeech(QUESTION, QUESTION)).toBe(false);
    expect(isHerSpeech('यह बढ़ रहा है या कम', QUESTION)).toBe(false);
  });

  it('ignores one misheard word among the app’s own', () => {
    expect(isHerSpeech('यह बड़ा रहा है', QUESTION)).toBe(false);
    expect(isHerSpeech('बुखार', QUESTION)).toBe(false);
  });

  it('hears her when she says something else', () => {
    expect(isHerSpeech('मुझे बुखार भी आता है', QUESTION)).toBe(true);
    expect(isHerSpeech('यह बढ़ रहा है और मुझे बुखार भी आता है', QUESTION)).toBe(true);
  });

  it('hears a single command or yes/no that the app did not say', () => {
    expect(isHerSpeech('रुको', QUESTION)).toBe(true);
    expect(isHerSpeech('नहीं', QUESTION)).toBe(true);
    expect(isHerSpeech('बस', QUESTION)).toBe(true);
    expect(isHerSpeech('नहीं', 'बुखार तो नहीं?')).toBe(false);
  });

  it('treats silence as nothing', () => {
    expect(isHerSpeech('   ', QUESTION)).toBe(false);
  });

  it('cuts the app’s words from the front of what was heard', () => {
    expect(stripEcho('यह बढ़ रहा है मुझे बुखार भी है', QUESTION)).toBe('मुझे बुखार भी है');
  });

  it('keeps a short overlap, which may be her own words', () => {
    expect(stripEcho('यह बढ़ गया है', QUESTION)).toBe('यह बढ़ गया है');
  });
});
