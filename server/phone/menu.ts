// Dev A: the menu of a call. Which patient is calling, what a spoken choice or a key means, and the two read-outs.
import { type Lang, normalise, wordCount } from '../../engine/extract';
import type { Phase } from '../../engine/machine';
import { instructionText } from '../../engine/prescription';
import { PATIENT_APPOINTMENT_ID } from '../../shared/seed';
import type { CareView } from '../../shared/types';
import phone from './phone.json';

export type LineKey = keyof typeof phone.lines;

export const LANG_KEYS: Record<string, Lang> = { '1': 'hi', '2': 'ta', '3': 'bn', '4': 'mr' };
export const LOCALE: Record<Lang, string> = { hi: 'hi-IN', ta: 'ta-IN', bn: 'bn-IN', mr: 'mr-IN' };

export const phoneLine = (key: LineKey, lang: Lang): string => phone.lines[key][lang];
export const languageChoices = (Object.keys(LOCALE) as Lang[]).map((lang) => ({ lang, text: phone.choose_language[lang] }));

const digits = (v: string | undefined) => (v ?? '').replace(/\D/g, '').slice(-10);

/** The patient whose number is calling. Only the last ten digits count: the country code varies. */
export function patientFor(from: string | undefined, env: Record<string, string | undefined>): string | null {
  const known = digits(env.PHONE_PATIENT_NUMBER);
  return known.length === 10 && digits(from) === known ? PATIENT_APPOINTMENT_ID : null;
}

/** The words a key stands for, written in the call's language so the language does not switch. */
const WORDS = {
  yes: { hi: 'हाँ', ta: 'ஆம்', bn: 'হ্যাঁ', mr: 'हो' },
  no: { hi: 'नहीं', ta: 'இல்லை', bn: 'না', mr: 'नाही' },
  morning: { hi: 'सुबह', ta: 'காலை', bn: 'সকাল', mr: 'सकाळी' },
  evening: { hi: 'शाम', ta: 'மாலை', bn: 'বিকেল', mr: 'संध्याकाळी' },
  add: { hi: 'बताना है', ta: 'இன்னும் சொல்ல', bn: 'আরও বলব', mr: 'अजून सांगायचं' },
  withdraw: { hi: 'वापस लो', ta: 'திரும்பப் பெறு', bn: 'ফিরিয়ে নাও', mr: 'परत घ्या' },
} satisfies Record<string, Record<Lang, string>>;

/** The keys that mean something in each part of the intake. Others are ignored. */
const KEYS: Partial<Record<Phase, Record<string, keyof typeof WORDS | '#'>>> = {
  greeting: { '1': 'yes', '2': 'no' },
  open: { '#': '#' },
  invite: { '2': 'no', '#': '#' },
  regather: { '2': 'no', '#': '#' },
  thinkCheck: { '1': 'yes', '2': 'no', '#': '#' },
  think: { '2': 'no', '#': '#' },
  readback: { '1': 'yes', '2': 'no' },
  edit: { '1': 'yes' },
  slot: { '1': 'morning', '2': 'evening' },
  postMenu: { '1': 'add', '2': 'withdraw' },
};

export function keyWord(digit: string, phase: Phase, lang: Lang): string | null {
  if (digit === '*') return 'dobara';
  const meaning = KEYS[phase]?.[digit];
  if (!meaning) return null;
  return meaning === '#' ? 'bas' : WORDS[meaning][lang];
}

// ---------- spoken choices ----------

/** Does what she said hold any of these? Parts of words count, for endings like "दवाइयाँ". */
const holds = (text: string, stems: string[]) => {
  const said = normalise(text);
  return stems.some((s) => said.includes(normalise(s)));
};
const is = (text: string, phrases: string[]) => phrases.some((p) => normalise(p) === normalise(text));

const LANGUAGE_NAMES: Record<Lang, string[]> = {
  hi: ['hindi', 'हिन्दी', 'हिंदी', 'இந்தி', 'ஹிந்தி', 'হিন্দি'],
  ta: ['tamil', 'तमिल', 'தமிழ்', 'তামিল'],
  bn: ['bangla', 'bengali', 'बंगाली', 'बांग्ला', 'বাংলা', 'பெங்காலி'],
  mr: ['marathi', 'मराठी', 'মারাঠি', 'மராத்தி'],
};

/** The language she named, or else the one the speech service heard her speak. */
export function chosenLanguage(text: string, heard: Lang | null): Lang | null {
  const named = (Object.keys(LANGUAGE_NAMES) as Lang[]).filter((l) => holds(text, LANGUAGE_NAMES[l]));
  if (named.length === 1) return named[0];
  return text.trim() ? heard : null;
}

export type Choice = 'tell' | 'time' | 'medicines' | 'repeat' | 'bye';

const CHOICES: Record<'tell' | 'time' | 'medicines' | 'repeat', string[]> = {
  medicines: ['dawa', 'medicine', 'दवा', 'दवाई', 'दवाइ', 'மருந்', 'ওষুধ', 'औषध'],
  time: ['samay', 'time', 'appointment', 'टाइम', 'समय', 'अपॉइंटमेंट', 'நேரம்', 'সময়', 'वेळ'],
  tell: ['batana', 'batani', 'takleef', 'problem', 'बताना', 'बतानी', 'तकलीफ', 'तकलीफ़', 'परेशानी', 'சொல்ல', 'பிரச்', 'বলব', 'বলতে', 'সমস্যা', 'सांगायच', 'त्रास'],
  repeat: ['dobara', 'phir se', 'दोबारा', 'फिर से', 'மீண்டும்', 'আবার', 'पुन्हा'],
};
const BYE = ['bas', 'बस', 'band karo', 'बंद करो', 'nahi', 'नहीं', 'இல்லை', 'போதும்', 'না', 'नाही', 'बंद करा'];
/** More words than this, with no one choice in them, is her starting on the problem. */
const STORY_WORDS = 7;

/** What she asked the menu for. Two at once is not guessed at: it may be the menu echoing back. */
export function menuChoice(text: string): Choice | null {
  if (is(text, BYE)) return 'bye';
  let found = (Object.keys(CHOICES) as (keyof typeof CHOICES)[]).filter((c) => holds(text, CHOICES[c]));
  // A long sentence is her starting on the problem, even if it mentions a medicine or a time.
  if (wordCount(text) > STORY_WORDS) return found.filter((c) => c !== 'tell').length >= 2 ? null : 'tell';
  // "समय बताना" asks for the time.
  if (found.includes('time') || found.includes('medicines')) found = found.filter((c) => c !== 'tell');
  return found.length === 1 ? found[0] : null;
}

/** When she is to see the doctor, or null when no appointment is coming. */
export function appointmentText(view: CareView, lang: Lang): string | null {
  const a = view.appointment;
  if (!a || a.status !== 'booked') return null;
  const day = new Date(`${a.slot_start.slice(0, 10)}T12:00:00`).toLocaleDateString(LOCALE[lang], { weekday: 'long', day: 'numeric', month: 'long' });
  const hour = Number(a.slot_start.slice(11, 13));
  const minute = a.slot_start.slice(14, 16);
  const part = phone.day_parts[hour < 12 ? 'morning' : hour < 16 ? 'noon' : 'evening'][lang];
  const time = `${hour % 12 || 12}${minute === '00' ? '' : `:${minute}`}`;
  return phoneLine('appointment', lang).replace('{day}', day).replace('{part}', part).replace('{time}', time);
}

/** Each medicine as the Care screen words it: fixed translations, never a machine's. */
export function medicineTexts(view: CareView, lang: Lang): string[] {
  return (view.prescription?.items ?? []).map((item) => instructionText(item, lang));
}
