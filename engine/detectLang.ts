// Which of our four languages an utterance is in, from its script and a few very common words.
// Returns the current language unless the evidence is clear, so one odd word never switches the voice.
// Note: the browser recogniser writes in the language it was started with, so with it a switch by voice
// works between Hindi and Marathi (and by typing for all four). With a key, Sarvam detects all four.
import { normalise } from './extract';
import { languageFromScript, languageOf } from './languages';

const MARATHI = ['आहे', 'आहेत', 'नाही', 'त्रास', 'पांढरे', 'खाज', 'होतं', 'होतो', 'माझं', 'माझा', 'मला', 'आणि', 'पासून', 'दुखतं'];
const HINDI = ['है', 'हैं', 'नहीं', 'मुझे', 'मेरा', 'मेरे', 'खुजली', 'दर्द', 'पानी', 'होता', 'रहा', 'रही', 'और', 'भी'];
const ROMAN_HINDI = ['mujhe', 'mera', 'mere', 'hai', 'nahi', 'khujli', 'dard', 'paani', 'bahut', 'raha', 'rahi'];

const score = (words: string[], markers: string[]) => {
  const set = new Set(markers.map(normalise));
  return words.filter((w) => set.has(w)).length;
};

export function detectLanguage(text: string, current: string): string {
  // A script only one of our languages is written in (Telugu, Kannada, Malayalam, Gujarati, Punjabi, Odia, Tamil, Santali).
  const byScript = languageFromScript(text);
  if (byScript) return byScript;
  // Bengali script is shared with Assamese: stay in Assamese if that is where she already is.
  if (/[\u0980-\u09FF]/.test(text)) return languageOf(current)?.rules === 'bn' ? current : 'bn';
  const words = normalise(text).split(' ').filter(Boolean);
  if (/[\u0900-\u097F]/.test(text)) {
    const mr = score(words, MARATHI);
    const hi = score(words, HINDI);
    if (mr >= 2 && mr > hi) return 'mr';
    if (hi >= 2 && hi > mr) return 'hi';
    return current;
  }
  return score(words, ROMAN_HINDI) >= 2 ? 'hi' : current;
}
