import { describe, expect, it } from 'vitest';
import destinations from '../../src/data/generated/destinations.json';
import geoMeta from '../../src/data/generated/geo-meta.json';
import { cleanToken, editDistance, parseCountryList, type PasteContext } from '../../src/lib/paste';
import type { Destination } from '../../src/data/types';

const ctx: PasteContext = {
  destinations: (destinations.destinations as Destination[]).filter((d) => d.core),
  territories: Object.values(geoMeta.territories).map((t) => ({ name: t.name, sovereign: t.sovereign })),
};
const parse = (t: string) => parseCountryList(t, ctx);
const ids = (t: string) => parse(t).matchedIds;

describe('pasted country lists', () => {
  it('reads one-per-line and comma-separated lists', () => {
    expect(ids('France\nJapan\nPeru')).toEqual(['fra', 'jpn', 'per']);
    expect(ids('France, Japan; Peru | Chile\tKenya / Egypt')).toEqual(['fra', 'jpn', 'per', 'chl', 'ken', 'egy']);
  });

  it('strips bullets, numbering, checkmarks, years and notes', () => {
    const text = '1. France\n2) Spain (2019)\n- Italy – honeymoon\n• Greece ✅\n* [x] Portugal\nMorocco: 2015, 2018';
    expect(ids(text)).toEqual(['fra', 'esp', 'ita', 'grc', 'prt', 'mar']);
    expect(cleanToken('  12. "Viet Nam" (twice) ')).toBe('Viet Nam');
  });

  it('recognises aliases, accents, capitalised ISO codes and flag emoji', () => {
    expect(ids('USA\nUK\nBurma\nTurkey\nCzech Republic\nIvory Coast\nHoly See')).toEqual(['usa', 'gbr', 'mmr', 'tur', 'cze', 'civ', 'vat']);
    expect(ids('côte d’ivoire, SÃO TOMÉ AND PRÍNCIPE, mexico')).toEqual(['civ', 'stp', 'mex']);
    expect(ids('DE, JPN, NZ')).toEqual(['deu', 'jpn', 'nzl']);
    expect(ids('🇯🇵 🇫🇷🇧🇷')).toEqual(['jpn', 'fra', 'bra']);
    expect(ids('🇮🇹 Italy')).toEqual(['ita']);
  });

  it('does not treat lowercase two-letter words as country codes', () => {
    expect(parse('de').entries[0]?.status).toBe('unknown');
  });

  it('keeps comma-containing names together', () => {
    expect(ids('Korea, South\nCongo, Democratic Republic of the')).toEqual(['kor', 'cod']);
    expect(ids('Korea, South, Japan')).toEqual(['kor', 'jpn']);
  });

  it('counts England/Scotland/Wales once as the United Kingdom and reports duplicates', () => {
    const r = parse('England\nScotland\nWales\nFrance\nfrance');
    expect(r.matchedIds).toEqual(['gbr', 'fra']);
    expect(r.duplicates).toBe(3);
  });

  it('suggests corrections for typos and partial names instead of guessing silently', () => {
    const r = parse('Phillipines\nColumbia\nBosnia\nTrinidad');
    expect(r.matchedIds).toEqual(['bih', 'tto']); // listed aliases match directly
    const byRaw = Object.fromEntries(r.entries.map((e) => [e.raw, e]));
    expect(byRaw.Phillipines).toMatchObject({ status: 'suggest', id: 'phl', via: 'typo', confidence: 'high' });
    expect(byRaw.Columbia).toMatchObject({ status: 'suggest', id: 'col' });
    expect(byRaw.Bosnia).toMatchObject({ status: 'match', id: 'bih' });
    expect(byRaw.Trinidad).toMatchObject({ status: 'match', id: 'tto' });
  });

  it('asks which country is meant for ambiguous names', () => {
    const e = parse('Congo').entries[0];
    expect(e).toMatchObject({ status: 'suggest', via: 'ambiguous', confidence: 'low' });
    expect(e.candidates).toEqual(['cog', 'cod']);
    expect(parse('Korea').entries[0].candidates).toEqual(['kor', 'prk']);
  });

  it('flags territories that are not one of the 197, pointing to the associated state', () => {
    const r = parse('Hong Kong\nGreenland\nPuerto Rico\nAntarctica');
    expect(r.matchedIds).toEqual([]);
    expect(r.entries.map((e) => [e.status, e.id ?? null])).toEqual([
      ['territory', 'chn'], ['territory', 'dnk'], ['territory', 'usa'], ['territory', null],
    ]);
  });

  it('lists unrecognised entries and ignores blank lines', () => {
    const r = parse('\n\nAtlantis\n\nFrance\n');
    expect(r.matchedIds).toEqual(['fra']);
    expect(r.entries.filter((e) => e.status === 'unknown').map((e) => e.raw)).toEqual(['Atlantis']);
  });

  it('handles a large paste quickly', () => {
    const big = ctx.destinations.map((d) => d.name).join('\n');
    const t0 = performance.now();
    const r = parse(big);
    // "Congo" alone is ambiguous (Republic of the Congo vs DR Congo), so it is asked about.
    expect(r.matchedIds).toHaveLength(196);
    expect(r.entries.find((e) => e.raw === 'Congo')).toMatchObject({ status: 'suggest', via: 'ambiguous' });
    expect(performance.now() - t0).toBeLessThan(1500);
  });

  it('computes edit distance with adjacent swaps', () => {
    expect(editDistance('peru', 'pure')).toBe(2);
    expect(editDistance('nepla', 'nepal')).toBe(1);
    expect(editDistance('abc', 'abc')).toBe(0);
  });
});
