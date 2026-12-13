// Preserve the aggregate request budget while allowing one long answer between pauses.
export const STORY_CHARS = 80_000;

export function validStory(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 40 &&
    value.every(u => typeof u === 'string' && u.trim()) &&
    value.reduce((n, u) => n + u.length, 0) <= STORY_CHARS;
}
