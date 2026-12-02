/**
 * Freedom in the World 2025 scorecard parser.
 * Reads ONLY the edition-specific block (class="scorecard fiw 2025") of a 2025
 * country report. Sidebar widgets on the same page show the current edition's
 * score and must never be used.
 */
export const FH_EDITION = 2025;

export interface FhRecord {
  slug: string;
  name: string;
  status: 'Free' | 'Partly Free' | 'Not Free';
  score: number;
  pr: number | null;
  cl: number | null;
  url: string;
  territory: boolean;
}

function decodeEntities(s: string): string {
  return s.replace(/&amp;/g, '&').replace(/&#039;|&#39;|&rsquo;/g, '’').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ');
}

/** Parse the edition-specific scorecard. Throws if the page is not the 2025 report. */
export function parseFreedomHouse(html: string, slug: string): FhRecord {
  const blockStart = html.indexOf(`class="scorecard fiw ${FH_EDITION}"`);
  if (blockStart < 0) throw new Error(`${slug}: no "scorecard fiw ${FH_EDITION}" block`);
  if (!/<title>[^<]*Freedom in the World 2025/.test(html)) throw new Error(`${slug}: page title is not the 2025 edition`);
  const block = html.slice(blockStart, blockStart + 6000);
  const h2 = block.match(/<h2 class="scorecard-header[^"]*">([\s\S]*?)<\/h2>/)?.[1] ?? '';
  const territory = h2.includes('class="territory"');
  const name = decodeEntities(h2.replace(/<[^>]+>/g, '').replace(/\*/g, '').trim());
  const status = block.match(/<div class="country-status status-[a-z-]+">([^<]+)<\/div>/)?.[1]?.trim();
  const score = block.match(/<div class="country-score">(-?\d+)<\/div>/)?.[1];
  const pr = block.match(/<span class="score-code">PR<\/span>[\s\S]*?<span class="country-score-actual">(-?\d+)<\/span>/)?.[1];
  const cl = block.match(/<span class="score-code">CL<\/span>[\s\S]*?<span class="country-score-actual">(-?\d+)<\/span>/)?.[1];
  // The block must end before "Last Year's Score" so we never read the previous edition.
  const prevIdx = block.indexOf('score-previous-year');
  const prIdx = block.indexOf('score-code">PR');
  if (prevIdx >= 0 && prIdx > prevIdx) throw new Error(`${slug}: PR appears after previous-year block`);
  if (!name || !status || score == null) throw new Error(`${slug}: could not parse scorecard`);
  if (!['Free', 'Partly Free', 'Not Free'].includes(status)) throw new Error(`${slug}: unexpected status ${status}`);
  return {
    slug,
    name,
    status: status as FhRecord['status'],
    score: Number(score),
    pr: pr != null ? Number(pr) : null,
    cl: cl != null ? Number(cl) : null,
    url: `https://freedomhouse.org/country/${slug}/freedom-world/${FH_EDITION}`,
    territory,
  };
}

