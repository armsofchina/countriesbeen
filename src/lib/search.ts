/** Offline country search: case/accent-insensitive, aliases and ISO codes, ranked. */
import { normalizeText } from './text';
import type { Destination } from '../data/types';

export interface SearchEntry {
  id: string;
  name: string;
  keys: { text: string; kind: 'name' | 'alias' | 'code' }[];
}

export function buildSearchIndex(destinations: Destination[]): SearchEntry[] {
  return destinations.map((d) => {
    const keys: SearchEntry['keys'] = [{ text: normalizeText(d.name), kind: 'name' }];
    for (const a of d.aliases) keys.push({ text: normalizeText(a), kind: 'alias' });
    keys.push({ text: d.iso2.toLowerCase(), kind: 'code' }, { text: d.iso3.toLowerCase(), kind: 'code' });
    return { id: d.id, name: d.name, keys };
  });
}

export interface SearchHit {
  id: string;
  name: string;
  score: number;
  matched: string | null;
}

/** Returns ranked matches. Exact > prefix > word-prefix > substring; names beat aliases. */
export function searchDestinations(index: SearchEntry[], query: string, limit = 8): SearchHit[] {
  const q = normalizeText(query);
  if (!q) return [];
  const qc = q.replace(/ /g, '');
  const hits: SearchHit[] = [];
  for (const e of index) {
    let best = 0;
    let matched: string | null = null;
    for (const k of e.keys) {
      let s = 0;
      if (k.kind === 'code') {
        if (k.text === q) s = 90;
      } else if (k.text === q) s = 100;
      else if (k.text.startsWith(q)) s = 80;
      else if (k.text.split(' ').some((w) => w.startsWith(q))) s = 60;
      else if (qc.length >= 3 && k.text.replace(/ /g, '').startsWith(qc)) s = 55; // "cote d ivoire" vs "cote divoire"
      else if (q.length >= 3 && k.text.includes(q)) s = 40;
      if (s && k.kind === 'alias') s -= 5;
      if (s > best) {
        best = s;
        matched = k.kind === 'name' ? null : k.text;
      }
    }
    if (best) hits.push({ id: e.id, name: e.name, score: best, matched });
  }
  return hits.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}
