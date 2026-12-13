import { describe, expect, it } from 'vitest';
import { LANGUAGES, inScript, isCore, languageFromScript, languageOf, rulesLang, shortCode } from './languages';

// The 22 languages Saaras v4 lists, plus English (docs.sarvam.ai, Saaras language support table).
const SARVAM_CODES = [
  'hi-IN', 'bn-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'od-IN', 'pa-IN', 'ta-IN', 'te-IN', 'en-IN', 'gu-IN', 'as-IN', 'ur-IN', 'ne-IN', 'kok-IN', 'ks-IN',
  'sd-IN', 'sa-IN', 'sat-IN', 'mni-IN', 'brx-IN', 'mai-IN', 'doi-IN',
];

describe('language registry', () => {
  it('has every language Sarvam can detect, and nothing else', () => {
    expect(LANGUAGES.map((l) => l.sarvam).sort()).toEqual([...SARVAM_CODES].sort());
  });

  it('reads any form of a code the way Sarvam and browsers write it', () => {
    expect(shortCode('kok-IN')).toBe('kok');
    expect(shortCode('TE-in')).toBe('te');
    expect(shortCode('or-IN')).toBe('od'); // browsers say "or" for Odia
    expect(languageOf('sat-IN')?.name).toBe('Santali');
    expect(languageOf('xx-IN')).toBeUndefined();
    expect(languageOf(null)).toBeUndefined();
  });

  it('knows the four languages with hand-written lines and rules', () => {
    for (const c of ['hi', 'ta', 'bn', 'mr']) expect(isCore(c)).toBe(true);
    for (const c of ['te', 'kn', 'kok', 'en']) expect(isCore(c)).toBe(false);
  });

  it('reads every language as a core language of the same script', () => {
    expect(rulesLang('te')).toBe('hi');
    expect(rulesLang('as')).toBe('bn'); // Assamese is written in Bengali script
    expect(rulesLang('ne')).toBe('hi'); // Nepali is written in Devanagari
    expect(rulesLang('ta')).toBe('ta');
    expect(rulesLang('nonsense')).toBe('hi');
  });

  it('gives every language a way to be spoken, or says plainly it has none', () => {
    for (const l of LANGUAGES) {
      const hasVoice = Boolean(l.voice) || Boolean(l.voiceLike);
      if (l.voiceLike) expect(languageOf(l.voiceLike)?.voice).toBeDefined(); // the lender really has a voice
      // The ones with no voice at all are exactly the ones in scripts no Bulbul voice reads.
      if (!hasVoice) expect(['ur', 'ks', 'sd', 'sat', 'mni']).toContain(l.code);
    }
  });

  it('only uses Bulbul voices whose names are lowercase, as the API needs', () => {
    for (const l of LANGUAGES) if (l.voice) expect(l.voice.speaker).toBe(l.voice.speaker.toLowerCase());
  });
});

describe('scripts', () => {
  it('recognises text in each script', () => {
    expect(inScript('te', 'నాకు మూడు రోజులుగా జ్వరం ఉంది')).toBe(true);
    expect(inScript('ml', 'എനിക്ക് പനി ഉണ്ട്')).toBe(true);
    expect(inScript('pa', 'ਮੈਨੂੰ ਤਿੰਨ ਦਿਨਾਂ ਤੋਂ ਬੁਖਾਰ ਹੈ')).toBe(true);
    expect(inScript('ur', 'مجھے تین دن سے بخار ہے')).toBe(true);
    expect(inScript('te', 'I have a fever')).toBe(false);
    expect(inScript('hi', 'नीचे सफ़ेद पानी')).toBe(true);
  });

  it('names the language from a script only one of ours uses', () => {
    expect(languageFromScript('నాకు జ్వరం ఉంది')).toBe('te');
    expect(languageFromScript('ನನಗೆ ಜ್ವರ ಇದೆ')).toBe('kn');
    expect(languageFromScript('એક દિવસથી તાવ છે')).toBe('gu');
    expect(languageFromScript('தமிழ்')).toBe('ta');
  });

  it('does not guess when a script is shared', () => {
    expect(languageFromScript('मुझे बुखार है')).toBeUndefined(); // Hindi, Marathi, Nepali ...
    expect(languageFromScript('আমার জ্বর')).toBeUndefined(); // Bengali, Assamese
    expect(languageFromScript('hello')).toBeUndefined();
  });
});

describe('what the browser can listen for', () => {
  it('uses the language itself where Chrome knows it', async () => {
    const { recognitionCode } = await import('./languages');
    expect(recognitionCode('te')).toBe('te-IN');
    expect(recognitionCode('ur')).toBe('ur-IN');
    expect(recognitionCode('ne')).toBe('ne-NP');
  });

  it('uses the nearest language of the same script where it does not', async () => {
    const { recognitionCode } = await import('./languages');
    expect(recognitionCode('kok')).toBe('hi-IN'); // Konkani, in Devanagari
    expect(recognitionCode('sat')).toBe('hi-IN');
    expect(recognitionCode('as')).toBe('bn-IN'); // Assamese, in Bengali script
    expect(recognitionCode('od')).toBe('hi-IN');
    expect(recognitionCode('nonsense')).toBe('hi-IN');
  });
});

describe('believing a speech service about the language of a short reply', () => {
  it('trusts a reply of three words or more', async () => {
    const { trustLanguage } = await import('./languages');
    expect(trustLanguage('मला खाज येत आहे', 'mr', 'hi', 4)).toBe(true);
  });

  it('trusts a short reply in a script only one language uses: "I did not understand" in Telugu', async () => {
    const { trustLanguage } = await import('./languages');
    expect(trustLanguage('అర్థం కాలేదు', 'te', 'hi', 2)).toBe(true);
    expect(trustLanguage('அவன்', 'ta', 'hi', 1)).toBe(true);
  });

  it('does not switch on one or two words in a shared script', async () => {
    const { trustLanguage } = await import('./languages');
    expect(trustLanguage('नहीं', 'mr', 'hi', 1)).toBe(false); // Devanagari: Hindi, Marathi, Nepali ...
    expect(trustLanguage('না', 'as', 'bn', 1)).toBe(false); // Bengali script: Bengali or Assamese?
    expect(trustLanguage('না', 'as', 'as', 1)).toBe(true); // already in that language: nothing to doubt
    expect(trustLanguage('হ্যাঁ', 'as', 'hi', 1)).toBe(false); // Bengali script: Bengali or Assamese
  });

  it('has nothing to doubt when the language is the same, or none was reported', async () => {
    const { trustLanguage } = await import('./languages');
    expect(trustLanguage('haan', 'hi', 'hi', 1)).toBe(true);
    expect(trustLanguage('haan', undefined, 'hi', 1)).toBe(true);
  });

  it('does not trust a short reply whose script contradicts the reported language', async () => {
    const { trustLanguage } = await import('./languages');
    expect(trustLanguage('అవును', 'kn', 'hi', 1)).toBe(false); // Telugu script, reported as Kannada
  });
});
