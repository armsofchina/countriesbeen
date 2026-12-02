/**
 * Text normalisation shared by the app (search) and the data pipeline.
 * Case-insensitive and accent-insensitive; punctuation collapses to spaces.
 */
const SPECIAL: Record<string, string> = {
  ø: 'o', Ø: 'o', æ: 'ae', Æ: 'ae', œ: 'oe', Œ: 'oe', ß: 'ss', đ: 'd', Đ: 'd',
  ł: 'l', Ł: 'l', ı: 'i', þ: 'th', Þ: 'th', ð: 'd', Ð: 'd',
};

export function normalizeText(input: string): string {
  return input
    .replace(/[øØæÆœŒßđĐłŁıþÞðÐ]/g, (c) => SPECIAL[c] ?? c)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’‘`´.]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
}

/** Locale-aware alphabetical comparison used for list sorting. */
const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
export function compareNames(a: string, b: string): number {
  return collator.compare(a, b);
}
