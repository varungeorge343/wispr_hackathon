// Dev A: the short follow-up for what is still missing (v4 4.4). At most two topics, never anything
// she has already said and never an intimate (B) topic.
import type { CoverageItem } from '../shared/types';
import { BANK_BY_ID, type Group, type Lang } from './extract';
import script from './script.json';

/** Which missing items to ask about first, most useful first: since when and how bad, then the detail. */
const PRIORITY = ['C2', 'C3', 'D1', 'D2', 'C5', 'C7', 'C6', 'C8', 'C4', 'D3', 'M3', 'M4', 'U1', 'U2', 'P1', 'P2', 'F2', 'F1', 'C9', 'L1', 'L2', 'D4', 'B2', 'B3', 'B8', 'B9', 'B7'];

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

/** The one follow-up: the two most useful missing topics, from any group. Null once asked or if nothing is missing. */
export function buildFollowUp(coverage: CoverageItem[], lang: Lang, asked: readonly Group[]): FollowUp | null {
  if (asked.length) return null;
  const itemIds = missingItems(coverage)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 2);
  if (!itemIds.length) return null;
  const group = BANK_BY_ID.get(itemIds[0])!.group;

  // Item questions exist in Hindi and English; other languages get one line for the leading group.
  const build = (l: Lang | 'en') => {
    const question = l === 'hi' || l === 'en' ? itemIds.map((id) => BANK_BY_ID.get(id)!.ask[l]).join(' ') : LINES[`followup_${group}`][l];
    return `${LINES.followup_intro[l]} ${question}`;
  };
  const en = lang === 'hi' ? build('en') : `${LINES.followup_intro.en} ${LINES[`followup_${group}`].en}`;
  return { text: build(lang), en, group, itemIds };
}

function rank(id: string): number {
  const i = PRIORITY.indexOf(id);
  return i < 0 ? 99 : i;
}
