import { describe, expect, it } from 'vitest';
import visasFile from '../../src/data/generated/visas.json';
import destinationsFile from '../../src/data/generated/destinations.json';
import {
  decodeToken, encodeRequirement, isPassportId, parseDatasetDate, requirementFor, visaBadge, visaDetail, type VisaFile,
} from '../../src/shared/visa';

const V = visasFile as unknown as VisaFile;
const DEST = (destinationsFile as { destinations: { id: string; core: boolean }[] }).destinations;

describe('visa token codec', () => {
  it('encodes every value the Passport Index dataset uses', () => {
    expect(encodeRequirement('90')).toBe('F90');
    expect(encodeRequirement('visa free')).toBe('F');
    expect(encodeRequirement('visa on arrival')).toBe('A');
    expect(encodeRequirement('eta')).toBe('T');
    expect(encodeRequirement('e-visa')).toBe('E');
    expect(encodeRequirement('visa required')).toBe('V');
    expect(encodeRequirement('no admission')).toBe('N');
    expect(encodeRequirement('-1')).toBe('S');
    expect(encodeRequirement('covid ban')).toBeNull();
    expect(encodeRequirement('0')).toBeNull();
  });

  it('decodes tokens back to a requirement', () => {
    expect(decodeToken('F90')).toEqual({ kind: 'free', days: 90 });
    expect(decodeToken('F')).toEqual({ kind: 'free' });
    expect(decodeToken('A')).toEqual({ kind: 'voa' });
    expect(decodeToken('T')).toEqual({ kind: 'eta' });
    expect(decodeToken('E')).toEqual({ kind: 'evisa' });
    expect(decodeToken('V')).toEqual({ kind: 'required' });
    expect(decodeToken('N')).toEqual({ kind: 'none' });
    expect(decodeToken('S')).toEqual({ kind: 'own' });
    expect(decodeToken('')).toBeNull();
    expect(decodeToken(undefined)).toBeNull();
  });

  it('labels badges and explanations', () => {
    expect(visaBadge({ kind: 'free', days: 90 })).toBe('Visa-free · 90 days');
    expect(visaBadge({ kind: 'free' })).toBe('Visa-free');
    expect(visaBadge({ kind: 'voa' })).toBe('Visa on arrival');
    expect(visaBadge({ kind: 'evisa' })).toBe('eVisa');
    expect(visaBadge({ kind: 'required' })).toBe('Visa required');
    expect(visaDetail({ kind: 'free', days: 30 })).toMatch(/30 days/);
  });

  it('reads the dataset date from the README and validates passport ids', () => {
    expect(parseDatasetDate('Last updated: **17 February 2026**.')).toBe('2026-02-17');
    expect(parseDatasetDate('This repo was last updated on 12 January 2025')).toBeNull();
    expect(isPassportId('usa')).toBe(true);
    expect(isPassportId('USA')).toBe(false);
    expect(isPassportId(null)).toBe(false);
  });
});

describe('bundled visa data', () => {
  it('covers every destination for every passport, with no gaps', () => {
    expect(V.dest).toEqual(DEST.map((d) => d.id));
    for (const d of DEST.filter((x) => x.core)) expect(V.rows[d.id], d.id).toBeDefined();
    expect(V.passports.map(([id]) => id)).toEqual(expect.arrayContaining(['hkg', 'mac']));
    for (const [id, row] of Object.entries(V.rows)) {
      const tokens = row.split(',');
      expect(tokens, id).toHaveLength(V.dest.length);
      expect(tokens.every((t) => decodeToken(t) !== null), id).toBe(true);
    }
    expect(V.version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('looks up known pairs', () => {
    expect(requirementFor(V, 'usa', 'gbr')?.kind).toBe('eta');
    expect(requirementFor(V, 'usa', 'can')).toEqual({ kind: 'free', days: 180 });
    expect(requirementFor(V, 'usa', 'chn')?.kind).toBe('required');
    expect(requirementFor(V, 'afg', 'alb')?.kind).toBe('evisa');
    expect(requirementFor(V, 'hkg', 'chn')?.kind).toBe('free');
    expect(requirementFor(V, 'fra', 'fra')).toEqual({ kind: 'own' });
    expect(requirementFor(V, 'zzz', 'fra')).toBeNull();
    expect(requirementFor(V, 'usa', 'zzz')).toBeNull();
  });
});
