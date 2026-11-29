// Dev A: the short follow-up for what is still missing (v4 4.4). At most two topics, never anything
// she has already said and never an intimate (B) topic.
import type { CoverageItem } from '../shared/types';
import { BANK_BY_ID, type Group, type Lang } from './extract';
import script from './script.json';

// The prototype asks about one group only, to keep the conversation short. The doctor asks the rest.
// The full design (v4 4.4) covers all three: ['problem', 'associated', 'health'].
const GROUPS: Group[] = ['associated'];
/** Which missing items to ask about first, most useful first. */
const PRIORITY = ['C5', 'C7', 'C6', 'C8', 'C4', 'D1', 'D2', 'D3', 'M3', 'M4', 'U1', 'U2', 'P1', 'P2', 'F2', 'F1', 'C9', 'L1', 'L2', 'D4', 'B2', 'B3', 'B8', 'B9', 'B7'];

type Line = Record<Lang | 'en', string>;
const LINES = script.lines as unknown as Record<string, Line>;

export interface FollowUp {
  text: string;
  en: string;
  group: Group;
  itemIds: string[];
}

export function missingItems(coverage: CoverageItem[]): string[] {
  return coverage
    .filter((c) => c.status === 'not_asked' && c.item_id !== 'C1')
    .filter((c) => {
      const item = BANK_BY_ID.get(c.item_id);
      return item && item.privacy !== 'B' && item.ask.hi;
    })
    .map((c) => c.item_id);
}

/** The next question, or null when every group has been asked or has nothing missing. */
export function buildFollowUp(coverage: CoverageItem[], lang: Lang, asked: readonly Group[]): FollowUp | null {
  const missing = missingItems(coverage);
  for (const group of GROUPS) {
    if (asked.includes(group)) continue;
    const itemIds = missing
      .filter((id) => BANK_BY_ID.get(id)?.group === group)
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, 2);
    if (!itemIds.length) continue;

    // Item questions exist in Hindi and English; other languages get one line per group.
    const build = (l: Lang | 'en') => {
      const question = l === 'hi' || l === 'en' ? itemIds.map((id) => BANK_BY_ID.get(id)!.ask[l]).join(' ') : LINES[`followup_${group}`][l];
      return asked.length ? question : `${LINES.followup_intro[l]} ${question}`;
    };
    const en = lang === 'hi' ? build('en') : `${asked.length ? '' : `${LINES.followup_intro.en} `}${LINES[`followup_${group}`].en}`;
    return { text: build(lang), en, group, itemIds };
  }
  return null;
}

function rank(id: string): number {
  const i = PRIORITY.indexOf(id);
  return i < 0 ? 99 : i;
}
