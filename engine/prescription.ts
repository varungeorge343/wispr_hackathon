// Dev A: reads a dictated prescription (Wispr Flow types it into a box) and words it for her.
// Rules only. A field the words do not state stays empty, so the doctor fills it: food and quantity
// are never guessed. The reason is matched to the fixed list in care.json and never translated.
import type { Food, PrescriptionItem, UnitKind } from '../shared/types';
import care from './care.json';
import type { Lang } from './extract';

export type CareLang = Lang | 'en';

/** What the words stated. The doctor completes it into a PrescriptionItem. */
export type DictatedItem = Partial<PrescriptionItem> &
  Pick<PrescriptionItem, 'medicine' | 'purpose_id'> & {
    purpose_en: string; // the doctor's words, shown while checking and never saved
    source: string; // the sentence as dictated
    unread: string; // words that were not used: the doctor checks the row before saving
    unsupported?: string; // weekly or as-needed: cannot be recorded
  };

const NUMBERS: Record<string, string> = {
  zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18', nineteen: '19', twenty: '20', thirty: '30', forty: '40', fifty: '50', sixty: '60', seventy: '70', eighty: '80', ninety: '90', half: '½',
};

const NEGATION = /\b(?:not|no|never|don'?t|avoid|without|except|stop)\b/;

export function matchPurpose(text: string): string | null {
  const t = ` ${text.toLowerCase().replace(/[^a-z']+/g, ' ')} `;
  if (NEGATION.test(t)) return null; // "loose motions without fever" must not read as fever
  return care.purposes.find((p) => p.keywords.some((k) => t.includes(` ${k} `)))?.id ?? null;
}

const dose = (v: string) => (v === '½' ? 0.5 : Number(v));

/** Numbers as digits, fractions as ½, times as 8:30. */
function tidy(raw: string): string {
  return raw
    .replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[- ](one|two|three|four|five|six|seven|eight|nine)\b/gi, (_, tens: string, unit: string) => String(Number(NUMBERS[tens.toLowerCase()]) + Number(NUMBERS[unit.toLowerCase()])))
    .replace(/\b(?:one|1) and (?:a )?half\b/gi, '1½')
    .replace(/\bhalf an? (?=tab|cap)/gi, '½ ')
    .replace(/\b[a-z]+\b/gi, (w) => NUMBERS[w.toLowerCase()] ?? w)
    .replace(/(?<![\d/])1\s*\/\s*2(?![\d/])/g, '½')
    .replace(/\b(\d{1,2})[. ]([0-5]\d)(?=\s*[ap]\.?m\b)/gi, '$1:$2');
}

function parseOne(source: string): DictatedItem {
  const text = tidy(source);
  const lower = text.toLowerCase();
  const out: DictatedItem = { medicine: '', purpose_en: '', purpose_id: null, source, unread: '' };
  const spans: [number, number][] = [];
  let body = lower; // what is searched: the reason is taken out, so "night cramps" is not a time
  const all = (re: RegExp) => [...body.matchAll(new RegExp(re.source, 'g'))];
  const use = (matches: RegExpMatchArray[]) => {
    for (const m of matches) spans.push([m.index!, m.index! + m[0].length]);
    return matches;
  };
  const find = (re: RegExp) => use(all(re));
  /** The one value the matches agree on; undefined when there are none or they differ. */
  const only = <T,>(values: T[]) => (new Set(values.map((v) => JSON.stringify(v))).size === 1 ? values[0] : undefined);

  // "for body pain", never "for 5 days".
  const reason = all(/\b(?:for|to treat) (?![\d½])([a-z][a-z' -]*?)(?=$|[.,;]| before | after | with | for | at | if | when | whenever | only | and stop | stop | avoid | since | from | lasting |\s+\d)/).at(-1);
  if (reason) {
    use([reason]);
    out.purpose_en = text.slice(reason.index! + reason[0].length - reason[1].length, reason.index! + reason[0].length).trim();
    out.purpose_id = matchPurpose(out.purpose_en);
    const [a, b] = spans.at(-1)!;
    body = lower.slice(0, a) + ' '.repeat(b - a) + lower.slice(b);
  }

  // Food.
  const foods: Food[] = [];
  const food: [RegExp, Food][] = [
    [/\b(?:with or without food|any ?time)\b/, 'any'],
    [/\b(?:before (?:food|meals?|eating|breakfast|lunch|dinner)|(?:on an )?empty stomach)\b/, 'before'],
    [/\bafter (?:food|meals?|eating|breakfast|lunch|dinner)\b/, 'after'],
    [/(?<!or )(?<!out )\bwith (?:food|meals?|breakfast|lunch|dinner)\b/, 'with'],
  ];
  for (const [re, value] of food) if (find(re).length) foods.push(value);
  find(/(?:½|\b\d+) ?(?:an )?(?:hours?|minutes?)(?= (?:before|after))/);
  out.food = only(foods);

  // Times: clock times, else 1-0-1 style, else words.
  const clocks = find(/\b(?:at )?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b\.?/);
  const fourSlots = all(/(?<![\d.])[012½](?:\s*[-–—]\s*[012½]){3,}/);
  const codes = fourSlots.length ? [] : find(/(?<![\d.½])([012½])\s*(?:[-–—]|\s)\s*([012½])\s*(?:[-–—]|\s)\s*([012½])(?![\d½]|\.\d)/);
  find(/\bevery(?= (?:day|night|morning|evening|afternoon)\b)/);
  const morning = find(/\b(?:in the )?morning\b(?! sickness)/).length > 0;
  const afternoon = find(/\b(?:in the )?(?:afternoon|noon)\b/).length > 0;
  const night = find(/\b(?:at )?(?:night|bed ?time|evening)\b/).length > 0;
  const twice = find(/\b(?:twice (?:a day|daily)|2 times (?:a day|daily)|bd)\b/).length > 0;
  const thrice = find(/\b(?:thrice(?: a day| daily)?|3 times (?:a day|daily)|tds)\b/).length > 0;
  find(/\b(?:once (?:a day|daily)|od)\b/); // which time of day was not said
  const perDose = only(find(/(?<![\d.])(1½|½|\d+) (?:tab|tablet|cap|capsule|spoon)s?\b/).map((m) => m[1]));
  const manyDoses = all(/(?<![\d.])(1½|½|\d+) (?:tab|tablet|cap|capsule|spoon)s?\b/).length > 0;

  let slots: number[] | undefined;
  if (clocks.length) {
    const times = clocks.map((m) => {
      const hour = Number(m[1]);
      return hour >= 1 && hour <= 12 ? `${String((hour % 12) + (m[3] === 'p' ? 12 : 0)).padStart(2, '0')}:${m[2] ?? '00'}` : null;
    });
    if (times.every(Boolean) && !codes.length) {
      out.custom_times = times as string[];
      slots = [0, 0, 0];
    }
  } else if (codes.length) {
    slots = only(codes.map((m) => [dose(m[1]), dose(m[2]), dose(m[3])]));
    // A time named in words must be one the code gives.
    if (slots && [morning, afternoon, night].some((said, i) => said && slots![i] === 0)) slots = undefined;
  } else if (!fourSlots.length) {
    if (morning || afternoon || night) slots = [morning, afternoon, night].map(Number);
    else if (twice !== thrice) slots = twice ? [1, 0, 1] : [1, 1, 1];
  }
  if (slots && manyDoses) {
    const each = perDose === '½' ? 0.5 : Number(perDose);
    if (![0.5, 1, 2].includes(each)) slots = undefined;
    else if (each !== 1) slots = codes.length && !slots.every((v) => v === 0 || v === each) ? undefined : slots.map((v) => (v ? each : 0));
  }

  // A frequency and the times named must agree.
  const named = [morning, afternoon, night].filter(Boolean).length;
  const often = twice ? 2 : thrice ? 3 : 0;
  if (slots && often && named && named !== often) slots = undefined;
  if (slots && codes.length && often && slots.filter((v) => v > 0).length !== often) slots = undefined;
  // Clock times carry no dose, so a count or a time of day beside them cannot be kept.
  if (clocks.length && ((manyDoses && perDose !== '1') || morning || afternoon || night)) {
    slots = undefined;
    delete out.custom_times;
  }
  if (/\b\d*\.\d+ (?:tab|tablet|cap|capsule|spoon)|\bquarter\b|¼/.test(lower)) slots = undefined;

  // How long, and how many to buy. "review after 7 days" is not a length of treatment.
  const durations = find(/(?<![\d.½])(?<!(?:after|every|in|review|and|since|from|lasting|last|past) )\b(?:for )?(\d+) (day|week|month)s?\b/);
  out.days = only(durations.map((m) => Number(m[1]) * { day: 1, week: 7, month: 30 }[m[2] as 'day' | 'week' | 'month']));
  const bought = find(/(?<![\d.½])\b(\d+) (strip|packet|bottle|tube)s?\b/);
  const units = only(bought.map((m) => ({ units: Number(m[1]), unit: m[2] as UnitKind })));
  if (units) Object.assign(out, units);
  const huge = /\b(?:hundred|thousand)\b/.test(lower); // "a hundred and five days" is not 5
  if (huge) delete out.days;

  // Anything that makes the plain reading unsafe.
  const rest = spans.reduce((t, [a, b]) => t.slice(0, a) + ' '.repeat(b - a) + t.slice(b), lower);
  if (NEGATION.test(rest)) {
    slots = undefined;
    delete out.food;
    delete out.custom_times;
  }
  if (/\b(?:then|followed by|taper(?:ing)?|after that)\b/.test(lower)) {
    slots = undefined;
    delete out.days;
    delete out.custom_times;
  }
  const unsupported = /\b(?:weekly|(?:a|per|every) week|monthly|(?:a|per) month|alternate|every (?:other|\d+) (?:days?|weeks?)|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|fortnight(?:ly)?|single dose|stat|sos|prn|(?:when|if|as) (?:needed|required|necessary))\b/.exec(lower);
  if (unsupported) {
    out.unsupported = unsupported[0];
    slots = undefined;
    delete out.custom_times;
  }
  if (/\bevery \d+ hours?\b/.test(lower)) {
    slots = undefined;
    delete out.custom_times;
  }
  if (slots) [out.morning, out.afternoon, out.night] = slots;
  if (!out.food) delete out.food;
  if (out.days === undefined) delete out.days;

  // The medicine's name is everything before the first thing understood.
  const nameEnd = Math.min(text.length, ...spans.map(([a]) => a), rest.search(/\b(?:every|then|not|no|do|don'?t|once|weekly|sos|review)\b/) >>> 0, fourSlots[0]?.index ?? text.length);
  out.medicine = text
    .slice(0, nameEnd)
    .replace(/^\s*(?:(?:please )?(?:prescribe|give|start|add)\b)?\s*/i, '')
    .replace(/[\s,.;:-]+$/, '');

  // "500 mg two at night": a count left at the end of the name is a dose nobody read.
  const loose = /(?:(?:mg|mcg|ml|g|iu)|\d)\s+(½|1½|[1-9])$/i.exec(out.medicine)?.[1];
  if (loose) {
    delete out.morning;
    delete out.afternoon;
    delete out.night;
    delete out.custom_times;
  }

  // Words that were not used, so nothing is dropped without the doctor seeing it.
  const afterStrength = /\d+\s*(?:mg|mcg|ml|g|iu)?\s+((?!(?:mg|mcg|ml|g|iu|tab|tablet|capsule|cap|syrup|cream|ointment|drops|sr|xr|forte)\b)[a-z][a-z ]+)$/i.exec(out.medicine)?.[1];
  const longName = out.medicine.split(/\s+/).length > 5 ? out.medicine : undefined;
  const filler = /\b(?:tab|tablet|tablets|capsule|capsules|cap|a|an|the|and|take|it|at|in|on|of|to|daily|day|for|only|please|her|she|should|medicine)\b/g;
  const leftover = rest.slice(nameEnd).replace(filler, ' ').replace(/[^a-z0-9½.]+/g, ' ').replace(/(^| )[.]+(?= |$)/g, ' ').trim();
  out.unread = [loose, afterStrength ?? longName, leftover].filter(Boolean).join(' ');
  return out;
}

/** One entry per medicine. Say "next medicine", or put each on its own line. */
export function parseDictation(text: string): DictatedItem[] {
  return text
    .split(/\bnext (?:medicine|one)\b[,.:]?|(?:^|(?<=[.,]))\s*next\b[,:]|[\n;]+/i)
    .map((part) => part.replace(/^\s*\d+[.)]\s+/, '').replace(/^[\s,.]+/, '').trim())
    .filter(Boolean)
    .map(parseOne);
}

// ---------- wording for her ----------

type Item = Pick<PrescriptionItem, 'medicine' | 'morning' | 'afternoon' | 'night' | 'custom_times' | 'food' | 'days' | 'purpose_id'>;

export const SLOTS = ['morning', 'afternoon', 'night'] as const;
const show = (n: number) => (n === 0.5 ? '½' : n % 1 === 0.5 ? `${Math.floor(n)}½` : String(n));

/** "1-0-1", or the clock times. */
export function scheduleCode(item: Pick<Item, 'morning' | 'afternoon' | 'night' | 'custom_times'>): string {
  if (item.custom_times?.length) return item.custom_times.join(', ');
  return SLOTS.map((s) => show(item[s])).join('-');
}

export function purposeText(id: string | null, lang: CareLang): string {
  return care.purposes.find((p) => p.id === id)?.text[lang] ?? care.ui.ask_doctor[lang];
}

/** What is read aloud for one medicine. */
export function instructionText(item: Item, lang: CareLang): string {
  const stop = lang === 'en' || lang === 'ta' ? '.' : '।';
  const when = item.custom_times?.length
    ? item.custom_times.join(', ')
    : SLOTS.filter((s) => item[s] > 0).map((s) => `${care.slots[s][lang]} ${show(item[s])}`).join(', ');
  const parts = [item.medicine, purposeText(item.purpose_id, lang), when, care.food[item.food][lang], `${item.days} ${care.ui.days[lang]}`];
  return parts.map((p) => `${p.replace(/[.।]$/, '')}${stop}`).join(' ');
}
