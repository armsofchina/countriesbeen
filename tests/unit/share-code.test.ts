import { describe, expect, it } from 'vitest';
import destinations from '../../src/data/generated/destinations.json';
import { SHARE_V1_IDS, decodeShareCode, encodeShareCode, shareUrl } from '../../src/lib/share-code';

const core = destinations.destinations.filter((d) => d.core).map((d) => d.id);

describe('share codes', () => {
  it('v1 order is the frozen, alphabetical list of the 197 core destinations', () => {
    expect(SHARE_V1_IDS).toHaveLength(197);
    expect([...SHARE_V1_IDS]).toEqual([...core].sort());
    expect(new Set(SHARE_V1_IDS).size).toBe(197);
  });

  it('round-trips visited countries', () => {
    const visited = ['fra', 'jpn', 'per', 'xkx', 'vat', 'zwe', 'afg'];
    const map = decodeShareCode(encodeShareCode(visited));
    expect([...map.visited].sort()).toEqual([...visited].sort());
    expect(map.want).toBeNull();
  });

  it('is canonical: the same set always gives the same link, whatever the order or duplicates', () => {
    const a = encodeShareCode(['jpn', 'fra', 'per']);
    const b = encodeShareCode(new Set(['per', 'jpn', 'fra', 'fra']));
    expect(a).toBe(b);
    expect(encodeShareCode(['jpn', 'fra'])).not.toBe(a);
  });

  it('contains nothing but the country set (no ids, names, time or randomness)', () => {
    const code = encodeShareCode(['fra', 'jpn']);
    expect(code).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
    expect(code).not.toMatch(/fra|jpn|france|japan/i);
    expect(encodeShareCode(['fra', 'jpn'])).toBe(code);
  });

  it('handles empty and complete maps compactly', () => {
    expect(encodeShareCode([])).toBe('v1.0');
    expect(decodeShareCode('v1.0').visited).toEqual([]);
    const all = encodeShareCode(core);
    expect(all.length).toBeLessThanOrEqual(3 + 34);
    expect(decodeShareCode(all).visited).toHaveLength(197);
  });

  it('includes the wish list only when asked', () => {
    const code = encodeShareCode(['fra'], ['chl', 'nzl']);
    expect(code.split('.')).toHaveLength(3);
    const map = decodeShareCode(code);
    expect(map.visited).toEqual(['fra']);
    expect([...map.want!].sort()).toEqual(['chl', 'nzl']);
    expect(decodeShareCode(encodeShareCode(['fra'], [])).want).toEqual([]);
  });

  it('ignores ids outside the v1 core list', () => {
    expect(encodeShareCode(['fra', 'zzz'])).toBe(encodeShareCode(['fra']));
  });

  it('rejects malformed, non-canonical and future-version codes', () => {
    expect(() => decodeShareCode('')).toThrow();
    expect(() => decodeShareCode('hello')).toThrow(/not a valid/);
    expect(() => decodeShareCode('v2.AAAA')).toThrow(/newer version/);
    expect(() => decodeShareCode('v1.$$$')).toThrow();
    expect(() => decodeShareCode('v1.AAA')).toThrow(/canonical/);
    expect(() => decodeShareCode('v1.' + 'A'.repeat(40))).toThrow();
    expect(() => decodeShareCode('v1.' + '_'.repeat(34))).toThrow(/unknown country/);
  });

  it('accepts the fragment as found in location.hash', () => {
    const code = encodeShareCode(['ken']);
    expect(decodeShareCode(`#${code}`).visited).toEqual(['ken']);
  });

  it('puts the country set in the URL fragment, never the path or query', () => {
    const url = new URL(shareUrl('https://countriesbeen.vercel.app/', encodeShareCode(['fra'])));
    expect(url.pathname).toBe('/shared');
    expect(url.search).toBe('');
    expect(url.hash).toMatch(/^#v1\./);
  });
});

describe('share image helpers', async () => {
  const { regionBreakdown, shareImageFilename } = await import('../../src/lib/share-image');
  it('breaks visited countries down by UN region, covering all 197', () => {
    const r = regionBreakdown(['fra', 'ita', 'jpn', 'ken', 'per', 'aus']);
    expect(r.reduce((s, x) => s + x.total, 0)).toBe(197);
    expect(Object.fromEntries(r.map((x) => [x.region, x.visited]))).toEqual({ Africa: 1, Americas: 1, Asia: 1, Europe: 2, Oceania: 1 });
  });
  it('uses dated file names', () => {
    expect(shareImageFilename(new Date('2026-12-03T10:00:00Z'))).toBe('country-tracker-map-2026-12-03.png');
  });
});
