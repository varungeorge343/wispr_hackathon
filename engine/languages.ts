// Every language Sarvam can detect (Saaras v4: 22 Indian languages and English), and what the app can do in each.
// Sources: docs.sarvam.ai (Saaras language list, Bulbul voices, Sarvam-Translate). Checked December 2026.
//
// Three levels of support:
//   core    hi, ta, bn, mr: hand-written lines and rules (phrase list, summary templates).
//   spoken  all the others: the app's lines are translated by Sarvam-Translate when she first speaks the language,
//           and the model reads what she says. The rules read them as the core language of the same script.
//   voice   whether Bulbul can speak the language. Where it cannot, a voice of the same script reads it, or the
//           browser's own voice does, or the text is only shown.

/** Languages with hand-written lines and rules. */
export type CoreLang = 'hi' | 'ta' | 'bn' | 'mr';

export interface BulbulVoice {
  model: 'bulbul:v4-flash' | 'bulbul:v3';
  speaker: string;
}

export interface LanguageInfo {
  /** Short code the app uses everywhere: "te", "kok". */
  code: string;
  /** Sarvam's language_code for Saaras, Bulbul and Sarvam-Translate. */
  sarvam: string;
  name: string;
  native: string;
  /** Letters of its script (a regular expression source, without brackets). */
  script: string;
  /** The core language the rules read her words as: the one with the same script. */
  rules: CoreLang;
  /** A Bulbul voice for the language itself (a female one). */
  voice?: BulbulVoice;
  /** No voice of its own: a language written in the same script lends its voice. */
  voiceLike?: string;
  /** BCP-47 for the browser's speech, used when Bulbul cannot speak it. */
  browser: string;
}

const DEVANAGARI = '\\u0900-\\u097F';
const BENGALI = '\\u0980-\\u09FF';
const ARABIC = '\\u0600-\\u06FF\\u0750-\\u077F\\uFB50-\\uFDFF\\uFE70-\\uFEFF';

const v4 = (speaker: string): BulbulVoice => ({ model: 'bulbul:v4-flash', speaker });
/** Bulbul v3 covers Malayalam, Odia and Punjabi, which v4 Flash has no female voice for. */
const v3 = (speaker: string): BulbulVoice => ({ model: 'bulbul:v3', speaker });

export const LANGUAGES: readonly LanguageInfo[] = [
  { code: 'hi', sarvam: 'hi-IN', name: 'Hindi', native: 'हिन्दी', script: DEVANAGARI, rules: 'hi', voice: v4('ritu_hi_medical'), browser: 'hi-IN' },
  { code: 'bn', sarvam: 'bn-IN', name: 'Bengali', native: 'বাংলা', script: BENGALI, rules: 'bn', voice: v4('roopa_bn_conversational'), browser: 'bn-IN' },
  // There is no female Tamil voice in v4 Flash, so the Hindi one reads Tamil.
  { code: 'ta', sarvam: 'ta-IN', name: 'Tamil', native: 'தமிழ்', script: '\\u0B80-\\u0BFF', rules: 'ta', voice: v4('ritu_hi_medical'), browser: 'ta-IN' },
  { code: 'mr', sarvam: 'mr-IN', name: 'Marathi', native: 'मराठी', script: DEVANAGARI, rules: 'mr', voice: v4('ishita_mr_conversational'), browser: 'mr-IN' },
  { code: 'te', sarvam: 'te-IN', name: 'Telugu', native: 'తెలుగు', script: '\\u0C00-\\u0C7F', rules: 'hi', voice: v4('kavitha_te_conversation'), browser: 'te-IN' },
  { code: 'kn', sarvam: 'kn-IN', name: 'Kannada', native: 'ಕನ್ನಡ', script: '\\u0C80-\\u0CFF', rules: 'hi', voice: v4('chaitra_kn_conversation'), browser: 'kn-IN' },
  { code: 'ml', sarvam: 'ml-IN', name: 'Malayalam', native: 'മലയാളം', script: '\\u0D00-\\u0D7F', rules: 'hi', voice: v3('ishita'), browser: 'ml-IN' },
  { code: 'gu', sarvam: 'gu-IN', name: 'Gujarati', native: 'ગુજરાતી', script: '\\u0A80-\\u0AFF', rules: 'hi', voice: v4('pooja_gu_conversational'), browser: 'gu-IN' },
  { code: 'pa', sarvam: 'pa-IN', name: 'Punjabi', native: 'ਪੰਜਾਬੀ', script: '\\u0A00-\\u0A7F', rules: 'hi', voice: v3('ishita'), browser: 'pa-IN' },
  { code: 'od', sarvam: 'od-IN', name: 'Odia', native: 'ଓଡ଼ିଆ', script: '\\u0B00-\\u0B7F', rules: 'hi', voice: v3('ishita'), browser: 'or-IN' },
  // No Bulbul voice. These are written in Devanagari or Bengali script, so that script's voice reads them
  // (a close approximation, not a native accent).
  { code: 'as', sarvam: 'as-IN', name: 'Assamese', native: 'অসমীয়া', script: BENGALI, rules: 'bn', voiceLike: 'bn', browser: 'as-IN' },
  { code: 'ne', sarvam: 'ne-IN', name: 'Nepali', native: 'नेपाली', script: DEVANAGARI, rules: 'hi', voiceLike: 'hi', browser: 'ne-NP' },
  { code: 'kok', sarvam: 'kok-IN', name: 'Konkani', native: 'कोंकणी', script: DEVANAGARI, rules: 'hi', voiceLike: 'hi', browser: 'kok-IN' },
  { code: 'mai', sarvam: 'mai-IN', name: 'Maithili', native: 'मैथिली', script: DEVANAGARI, rules: 'hi', voiceLike: 'hi', browser: 'mai-IN' },
  { code: 'doi', sarvam: 'doi-IN', name: 'Dogri', native: 'डोगरी', script: DEVANAGARI, rules: 'hi', voiceLike: 'hi', browser: 'doi-IN' },
  { code: 'brx', sarvam: 'brx-IN', name: 'Bodo', native: 'बड़ो', script: DEVANAGARI, rules: 'hi', voiceLike: 'hi', browser: 'brx-IN' },
  { code: 'sa', sarvam: 'sa-IN', name: 'Sanskrit', native: 'संस्कृतम्', script: DEVANAGARI, rules: 'hi', voiceLike: 'hi', browser: 'sa-IN' },
  // No Bulbul voice and no script a Bulbul voice can read: the browser's voice if it has one, else the text is shown.
  { code: 'ur', sarvam: 'ur-IN', name: 'Urdu', native: 'اردو', script: ARABIC, rules: 'hi', browser: 'ur-IN' },
  { code: 'ks', sarvam: 'ks-IN', name: 'Kashmiri', native: 'कॉशुर', script: `${ARABIC}${DEVANAGARI}`, rules: 'hi', browser: 'ks-IN' },
  { code: 'sd', sarvam: 'sd-IN', name: 'Sindhi', native: 'سنڌي', script: `${ARABIC}${DEVANAGARI}`, rules: 'hi', browser: 'sd-IN' },
  { code: 'sat', sarvam: 'sat-IN', name: 'Santali', native: 'ᱥᱟᱱᱛᱟᱲᱤ', script: '\\u1C50-\\u1C7F', rules: 'hi', browser: 'sat-IN' },
  { code: 'mni', sarvam: 'mni-IN', name: 'Manipuri', native: 'মৈতৈলোন্', script: `${BENGALI}\\uABC0-\\uABFF`, rules: 'bn', browser: 'mni-IN' },
  // English: the lines are already in the script data; the rules read it as Hindi.
  { code: 'en', sarvam: 'en-IN', name: 'English', native: 'English', script: 'A-Za-z', rules: 'hi', voice: v4('ritu_en_medical'), browser: 'en-IN' },
];

const BY_CODE = new Map(LANGUAGES.map((l) => [l.code, l]));

/** The short code for what Sarvam or the browser calls a language: "te-IN" → "te", "kok-IN" → "kok". */
export function shortCode(code: string | undefined | null): string | undefined {
  if (typeof code !== 'string') return undefined;
  const head = code.trim().toLowerCase().split(/[-_]/)[0];
  // Sarvam and browsers also say "or" for Odia.
  return head === 'or' ? 'od' : head || undefined;
}

/** What the app knows about a language, from any form of its code. Undefined if it is not one of ours. */
export function languageOf(code: string | undefined | null): LanguageInfo | undefined {
  const short = shortCode(code);
  return short ? BY_CODE.get(short) : undefined;
}

export const isCore = (code: string | undefined | null): code is CoreLang => code === 'hi' || code === 'ta' || code === 'bn' || code === 'mr';

/** The core language the rules read this language as. */
export function rulesLang(code: string | undefined | null): CoreLang {
  return languageOf(code)?.rules ?? 'hi';
}

/** True when the text is written in this language's script, apart from spaces and punctuation. */
export function inScript(code: string, text: string): boolean {
  const info = languageOf(code);
  if (!info) return false;
  return new RegExp(`^[${info.script}\\s.,'?!-]+$`, 'u').test(text);
}

/** The language a piece of text is written in, when its script belongs to only one of ours. */
export function languageFromScript(text: string): string | undefined {
  const found = new Set<string>();
  for (const l of LANGUAGES) {
    // Devanagari, Bengali and Arabic scripts are shared by several languages, so they say nothing on their own.
    if (l.code === 'en' || l.script.includes(DEVANAGARI) || l.script.includes(BENGALI) || l.script.includes(ARABIC)) continue;
    if (new RegExp(`[${l.script}]`, 'u').test(text)) found.add(l.code);
  }
  return found.size === 1 ? [...found][0] : undefined;
}

/**
 * Languages Chrome's own speech recognition can be set to. It is used here only to notice when she starts and
 * stops talking (Sarvam writes down what she says), so for any other language the one written in the same
 * script is used, rather than an error from a language the browser does not know.
 */
const BROWSER_RECOGNISES = new Set(['hi-IN', 'bn-IN', 'ta-IN', 'te-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'gu-IN', 'pa-IN', 'ur-IN', 'ne-NP', 'en-IN']);

export function recognitionCode(code: string | undefined | null): string {
  const info = languageOf(code);
  if (!info) return 'hi-IN';
  return BROWSER_RECOGNISES.has(info.browser) ? info.browser : (languageOf(info.rules)?.browser ?? 'hi-IN');
}

/**
 * Whether to believe a speech service's report that a reply was in `reported` when the conversation is in
 * `current`. A reply of three words or more is enough to judge by. A shorter one is trusted only when its
 * script belongs to that one language (Telugu, Tamil, Gujarati ...): "అర్థం కాలేదు" can only be Telugu. In a
 * script several languages share (Devanagari, Bengali) a word or two is not enough to switch on.
 */
export function trustLanguage(text: string, reported: string | undefined, current: string, words: number): boolean {
  if (!reported || shortCode(reported) === shortCode(current)) return true;
  if (words >= 3) return true;
  return languageFromScript(text) === shortCode(reported);
}
