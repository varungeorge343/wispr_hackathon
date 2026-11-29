// Dev A: while the app is speaking the mic also hears the app (on speakers). These two checks
// compare what the recogniser heard with what the app is saying, to find her words in it.
import { normalise } from '../../../engine/extract';

/** One of these alone is enough to stop the app, if the app is not saying it itself. */
const SHORT_ANSWERS = new Set(
  ['ruko', 'rukiye', 'stop', 'bas', 'dobara', 'haan', 'han', 'ji', 'nahi', 'nahin', 'no', 'रुको', 'रुकिए', 'बस', 'दोबारा', 'हाँ', 'जी', 'नहीं', 'ஆமா', 'இல்லை', 'হ্যাঁ', 'না', 'हो', 'नाही'].map(normalise),
);

/** True when what was heard is mostly not the app's own words. */
export function isHerSpeech(heard: string, spoken: string): boolean {
  // Judge only what follows the app's own words: she often starts in the middle of its sentence.
  const words = normalise(stripEcho(heard, spoken)).split(' ').filter(Boolean);
  const own = new Set(normalise(spoken).split(' '));
  const novel = words.filter((w) => !own.has(w));
  // Two or more, so that one misheard word of its own does not cut the app off.
  if (novel.length >= 2) return novel.length * 2 >= words.length;
  return words.length === 1 && novel.length === 1 && SHORT_ANSWERS.has(novel[0]);
}

/** Drops a leading run of three or more words that the app was saying, keeping the rest as heard. */
export function stripEcho(heard: string, spoken: string): string {
  const words = heard.split(/\s+/).filter((w) => normalise(w));
  const own = ` ${normalise(spoken)} `;
  let run = 0;
  while (run < words.length && own.includes(` ${words.slice(0, run + 1).map(normalise).join(' ')} `)) run++;
  return run >= 3 ? words.slice(run).join(' ') : heard.trim();
}
