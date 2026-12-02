import { afterEach, describe, expect, it } from 'vitest';
import { GET, POST } from '../../api/flights';

const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });

describe('Vercel /api/flights entry point', () => {
  it('GET reports configuration without exposing secrets', async () => {
    process.env.SEARCHAPI_API_KEY = 'super-secret';
    const res = await GET();
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, configured: true, provider: 'searchapi' });
    expect(JSON.stringify(body)).not.toContain('super-secret');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('POST without credentials returns a structured CREDENTIALS_MISSING error (never cached HTML)', async () => {
    delete process.env.SEARCHAPI_API_KEY;
    delete process.env.SERPAPI_API_KEY;
    const future = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const res = await POST(new Request('http://x/api/flights', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'search', origin: 'JFK', destinations: [{ key: 'p', label: 'Paris', airports: ['CDG'] }], tripType: 'one_way', departDate: future, adults: 1, children: 0, cabin: 'economy', currency: 'USD', alliance: 'any', maxStops: 'any' }),
    }));
    expect(res.status).toBe(503);
    expect(res.headers.get('content-type')).toMatch(/application\/json/);
    expect(await res.json()).toMatchObject({ ok: false, error: { code: 'CREDENTIALS_MISSING' } });
  });

  it('POST rejects malformed JSON', async () => {
    const res = await POST(new Request('http://x/api/flights', { method: 'POST', body: '{nope' }));
    expect(res.status).toBe(400);
  });
});
