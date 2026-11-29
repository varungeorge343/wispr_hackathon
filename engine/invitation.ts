// Dev A: the one invitation (v4 4.4). Names only the groups that still have gaps, with one or two
// examples each, and never mentions anything she has already said or any intimate (B) topic.
import type { CoverageItem } from '../shared/types';
import { BANK_BY_ID, type Group, type Lang } from './extract';
import script from './script.json';

const GROUPS: Group[] = ['problem', 'associated', 'health'];
/** Which missing items make the best examples, most useful first. */
const PRIORITY = ['C5', 'C7', 'C6', 'C8', 'C4', 'D1', 'D2', 'D3', 'M3', 'M4', 'U1', 'U2', 'P1', 'P2', 'F2', 'F1', 'C9', 'L1', 'L2', 'D4', 'B2', 'B3', 'B8', 'B9', 'B7'];

type Line = Record<Lang | 'en', string>;
const LINES = script.lines as unknown as Record<string, Line>;

export interface Invitation {
  text: string;
  en: string;
  groups: Group[];
  itemIds: string[];
}

export function missingItems(coverage: CoverageItem[]): string[] {
  return coverage
    .filter((c) => c.status === 'not_asked' && c.item_id !== 'C1')
    .filter((c) => {
      const item = BANK_BY_ID.get(c.item_id);
      return item && item.privacy !== 'B' && item.invite.hi;
    })
    .map((c) => c.item_id);
}

export function buildInvitation(coverage: CoverageItem[], lang: Lang): Invitation | null {
  const missing = missingItems(coverage);
  const byGroup = GROUPS.map((group) => ({
    group,
    ids: missing
      .filter((id) => BANK_BY_ID.get(id)?.group === group)
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, 2),
  })).filter((g) => g.ids.length);
  if (!byGroup.length) return null;

  const or = (script.or as Line)[lang];
  const build = (l: Lang | 'en') => {
    const orWord = l === 'en' ? 'or' : or;
    const pieces = byGroup.map(({ group, ids }, i) => {
      let phrase = LINES[`invite_${group}`][l];
      if (i === 0) phrase = phrase.replace(/^(और|and)\s+/, '');
      const examples = ids.map((id) => BANK_BY_ID.get(id)!.invite[l === 'en' ? 'en' : 'hi']);
      if (l === 'hi' || l === 'en') phrase += `, ${LINES.invite_like[l]} ${examples.join(` ${orWord} `)}`;
      return phrase;
    });
    return `${LINES.invite_intro[l]} ${pieces.join('; ')}। ${LINES.invite_outro[l]}`.replace('। ', l === 'en' || l === 'ta' ? '. ' : '। ');
  };
  return { text: build(lang), en: build('en'), groups: byGroup.map((g) => g.group), itemIds: byGroup.flatMap((g) => g.ids) };
}

function rank(id: string): number {
  const i = PRIORITY.indexOf(id);
  return i < 0 ? 99 : i;
}
