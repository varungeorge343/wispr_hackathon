// Which of our four languages an utterance is in, from its script and a few very common words.
// Returns the current language unless the evidence is clear, so one odd word never switches the voice.
// Note: the browser recogniser writes in the language it was started with, so with it a switch by voice
// works between Hindi and Marathi (and by typing for all four). With a key, Sarvam detects all four.
import { type Lang, normalise } from './extract';

const MARATHI = ['आहे', 'आहेत', 'नाही', 'त्रास', 'पांढरे', 'खाज', 'होतं', 'होतो', 'माझं', 'माझा', 'मला', 'आणि', 'पासून', 'दुखतं'];
const HINDI = ['है', 'हैं', 'नहीं', 'मुझे', 'मेरा', 'मेरे', 'खुजली', 'दर्द', 'पानी', 'होता', 'रहा', 'रही', 'और', 'भी'];
const ROMAN_HINDI = ['mujhe', 'mera', 'mere', 'hai', 'nahi', 'khujli', 'dard', 'paani', 'bahut', 'raha', 'rahi'];

const score = (words: string[], markers: string[]) => {
  const set = new Set(markers.map(normalise));
  return words.filter((w) => set.has(w)).length;
};

export function detectLanguage(text: string, current: Lang): Lang {
  if (/[஀-௿]/.test(text)) return 'ta';
  if (/[ঀ-৿]/.test(text)) return 'bn';
  const words = normalise(text).split(' ').filter(Boolean);
  if (/[ऀ-ॿ]/.test(text)) {
    const mr = score(words, MARATHI);
    const hi = score(words, HINDI);
    if (mr >= 2 && mr > hi) return 'mr';
    if (hi >= 2 && hi > mr) return 'hi';
    return current;
  }
  return score(words, ROMAN_HINDI) >= 2 ? 'hi' : current;
}
