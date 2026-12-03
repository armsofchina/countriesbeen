import { describe, expect, it } from 'vitest';
import { fmtPeople } from '../../src/lib/format';
import { LEGACY_TABS, TAB_VALUES } from '../../src/components/CountryPanel';

describe('fmtPeople (sheet header population)', () => {
  it('uses plain words for millions and billions', () => {
    expect(fmtPeople(123_103_479)).toBe('123.1 million people');
    expect(fmtPeople(1_463_865_525)).toBe('1.46 billion people');
    expect(fmtPeople(10_000_000)).toBe('10 million people');
    expect(fmtPeople(2_000_000_000)).toBe('2 billion people');
  });
  it('rounds smaller populations to the nearest thousand, but never to zero', () => {
    expect(fmtPeople(398_123)).toBe('398,000 people');
    expect(fmtPeople(82_904)).toBe('83,000 people');
    expect(fmtPeople(496)).toBe('496 people');
  });
});

describe('country sheet tabs', () => {
  it('maps the old attractions/history tab links onto Explore views', () => {
    expect(LEGACY_TABS.attractions).toBe('sights');
    expect(LEGACY_TABS.history).toBe('heritage');
    for (const t of Object.values(LEGACY_TABS)) expect(TAB_VALUES).toContain(t);
  });
});
