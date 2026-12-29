import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import oneway from '../fixtures/searchapi-oneway.json' with { type: 'json' };
import roundtrip from '../fixtures/serpapi-roundtrip.json' with { type: 'json' };
import { normalizeGoogleFlights } from '../../src/shared/normalize.ts';
import type { FlightSearchRequest, FlightSearchResponse } from '../../src/shared/flights.ts';
import { finalizeEvent, generateSecretKey, getPublicKey, type EventTemplate } from 'nostr-tools/pure';
import { decrypt as nip44Decrypt, encrypt as nip44Encrypt, getConversationKey } from 'nostr-tools/nip44';
import { decode } from 'nostr-tools/nip19';
import { startMockRelay, type MockRelay } from '../support/mock-relay.ts';
import { startMockBunker } from '../support/mock-bunker.ts';

type Pov = { lat: number; lng: number; altitude: number };
const pov = (page: Page) => page.evaluate(() => (window as unknown as { __countryTracker: { pointOfView(): Pov } }).__countryTracker.pointOfView());
const same = (a: Pov, b: Pov) => Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lng - b.lng) < 1e-6 && Math.abs(a.altitude - b.altitude) < 1e-6;

async function openGlobe(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => !!(window as unknown as { __countryTracker?: unknown }).__countryTracker, null, { timeout: 30_000 });
}

/** A tap with a realistic press duration (the globe resolves the target on the next rendered frame). */
async function tapAt(page: Page, pt: { x: number; y: number }) {
  const box = (await page.locator('.globe-wrap canvas').boundingBox())!;
  await page.mouse.move(box.x + pt.x, box.y + pt.y);
  await page.waitForTimeout(400);
  await page.mouse.down();
  await page.waitForTimeout(250);
  await page.mouse.up();
}

/**
 * A one-finger swipe made of real touch events (Chromium only), released slowly so it isn't a flick.
 * Each event waits for a frame, and SwiftShader renders the globe slowly, so keep steps few.
 */
async function swipe(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 4) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }] });
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(80);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/**
 * Waits until at least `count` travel records are saved on the device. Saving is
 * asynchronous, so a full page load straight after a tap can cut the last save short.
 */
async function waitForSaved(page: Page, count: number) {
  await expect.poll(() => page.evaluate(() => new Promise<number>((resolve) => {
    const open = indexedDB.open('country-tracker');
    open.onerror = () => resolve(-1);
    open.onsuccess = () => {
      const db = open.result;
      const q = db.transaction('travel').objectStore('travel').count();
      q.onsuccess = () => { db.close(); resolve(q.result); };
      q.onerror = () => { db.close(); resolve(-1); };
    };
  }))).toBeGreaterThanOrEqual(count);
}

async function searchCountry(page: Page, q: string) {
  await page.getByRole('combobox', { name: 'Search countries' }).fill(q);
  await page.keyboard.press('Enter');
}

function fakeResponse(req: FlightSearchRequest, raw: Record<string, unknown>, stage: 'search' | 'return' = 'search'): FlightSearchResponse {
  const norm = normalizeGoogleFlights(raw, { currency: req.currency, tripType: req.tripType, stage });
  return {
    ok: true, provider: 'searchapi', providerLabel: 'Google Flights results via SearchApi', retrievedAt: new Date().toISOString(), cached: false,
    request: req, partial: false, notes: ['Prices are for 1 traveller, as returned by Google Flights.'],
    groups: req.destinations.map((g) => ({
      key: g.key, label: g.label, airports: g.airports, status: 'ok' as const, itineraries: norm.itineraries,
      cheapest: Math.min(...norm.itineraries.map((i) => i.price ?? Infinity)),
    })),
  };
}

test.describe('globe', () => {
  test('default view is a real 3D WebGL globe that stays stationary', async ({ page }) => {
    await openGlobe(page);
    const isWebgl = await page.evaluate(() => {
      const c = document.querySelector('.globe-wrap canvas') as HTMLCanvasElement | null;
      return !!c && !!(c.getContext('webgl2') || c.getContext('webgl'));
    });
    expect(isWebgl).toBe(true);
    const a = await pov(page);
    await page.waitForTimeout(3000);
    expect(same(a, await pov(page))).toBe(true); // idle: no auto-rotation
  });

  test('search moves to the country once, opens details, then stops; closing and navigating keep it still', async ({ page }) => {
    await openGlobe(page);
    await searchCountry(page, 'Burma');
    await expect(page.getByRole('heading', { name: 'Myanmar' })).toBeVisible();
    await page.waitForTimeout(1500);
    const afterTransition = await pov(page);
    expect(Math.abs(afterTransition.lng - 96)).toBeLessThan(5);
    await page.waitForTimeout(1500);
    expect(same(afterTransition, await pov(page))).toBe(true);
    await page.getByRole('button', { name: 'Close details' }).click();
    await page.waitForTimeout(800);
    expect(same(afterTransition, await pov(page))).toBe(true);
    await page.getByRole('link', { name: 'Countries' }).click();
    await page.waitForTimeout(400);
    await page.getByRole('link', { name: 'Globe' }).click();
    await page.waitForTimeout(800);
    expect(same(afterTransition, await pov(page))).toBe(true);
  });

  test('manual zoom and reset controls work and settle', async ({ page }) => {
    await openGlobe(page);
    const start = await pov(page);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.waitForTimeout(600);
    const zoomed = await pov(page);
    expect(zoomed.altitude).toBeLessThan(start.altitude);
    await page.waitForTimeout(800);
    expect(same(zoomed, await pov(page))).toBe(true);
    await page.getByRole('button', { name: 'Reset globe' }).click();
    await page.waitForTimeout(900);
    expect(same(start, await pov(page))).toBe(true);
  });

  test('dragging rotates the globe and it settles promptly', async ({ page }) => {
    await openGlobe(page);
    const before = await pov(page);
    const box = (await page.locator('.globe-wrap canvas').boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(cx + i * 12, cy, { steps: 2 });
    await page.mouse.up();
    await page.waitForTimeout(1200);
    const settled = await pov(page);
    expect(Math.abs(settled.lng - before.lng)).toBeGreaterThan(1);
    await page.waitForTimeout(1000);
    expect(same(settled, await pov(page))).toBe(true);
  });

  test('tapping a visible country selects it (and the camera does not move)', async ({ page }) => {
    await openGlobe(page);
    // Algeria is near the centre of the default view on phones and desktops.
    const pt = await page.evaluate(() => (window as unknown as { __countryTracker: { screenCoords(lat: number, lng: number): { x: number; y: number } } }).__countryTracker.screenCoords(28, 3));
    await tapAt(page, pt);
    await expect(page.getByRole('heading', { name: 'Algeria' })).toBeVisible();
  });

  test('reduced motion makes search transitions immediate', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openGlobe(page);
    await searchCountry(page, 'Chile');
    await page.waitForTimeout(250);
    const a = await pov(page);
    await page.waitForTimeout(800);
    expect(same(a, await pov(page))).toBe(true);
    expect(Math.abs(a.lng + 71)).toBeLessThan(2);
  });

  test('falls back to a functional 2D map when WebGL is unavailable', async ({ page }) => {
    await page.addInitScript(() => {
      const proto = HTMLCanvasElement.prototype as unknown as { getContext: (type: string, ...rest: unknown[]) => unknown };
      const orig = proto.getContext;
      proto.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        if (/webgl/.test(type)) return null;
        return orig.call(this, type, ...rest);
      };
    });
    await page.goto('/');
    await expect(page.getByText(/2D map shown/)).toBeVisible();
    await page.locator('.flatmap path').filter({ has: page.locator('title', { hasText: /^Australia$/ }) }).click({ force: true });
    await expect(page.getByRole('heading', { name: 'Australia' })).toBeVisible();
  });

  for (const [q, name] of [['Vatican', 'Vatican City'], ['Monaco', 'Monaco'], ['San Marino', 'San Marino'], ['Liechtenstein', 'Liechtenstein'], ['Andorra', 'Andorra'], ['Nauru', 'Nauru'], ['Tuvalu', 'Tuvalu'], ['Palau', 'Palau'], ['Taiwan', 'Taiwan'], ['Kosovo', 'Kosovo']]) {
    test(`${name} is selectable`, async ({ page }) => {
      await openGlobe(page);
      await searchCountry(page, q);
      await expect(page.getByRole('heading', { name })).toBeVisible();
    });
  }

  test('microstate marker can be tapped on the globe', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openGlobe(page);
    await searchCountry(page, 'Malta');
    await expect(page.getByRole('heading', { name: 'Malta' })).toBeVisible();
    await page.getByRole('button', { name: 'Close details' }).click();
    const pt = await page.evaluate(() => (window as unknown as { __countryTracker: { screenCoords(lat: number, lng: number): { x: number; y: number } } }).__countryTracker.screenCoords(35.89, 14.44));
    await tapAt(page, pt);
    await expect(page.getByRole('heading', { name: 'Malta' })).toBeVisible();
  });
});

test.describe('offline', () => {
  test('after preparation the app reopens offline, shows never-viewed countries, and keeps changes', async ({ page, context }) => {
    await openGlobe(page);
    await expect(page.getByRole('button', { name: 'Ready for offline use' })).toBeVisible({ timeout: 60_000 });
    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => !!(window as unknown as { __countryTracker?: unknown }).__countryTracker, null, { timeout: 30_000 });
    // Direct route while offline
    await page.goto('/countries');
    await expect(page.getByRole('heading', { name: 'Countries' })).toBeVisible();
    await page.getByRole('searchbox', { name: /Filter countries/ }).fill('bhutan');
    await page.getByRole('button', { name: /^Bhutan/ }).click();
    await expect(page.getByText(/Population rank: \d+ of 197 destinations · 2025/)).toBeVisible();
    await expect(page.getByText('2025 edition · assesses 2024')).toBeVisible();
    await expect(page.getByRole('region', { name: /^Biggest cit/ })).toContainText('Thimphu');
    await page.getByRole('tab', { name: 'Explore' }).click();
    await expect(page.locator('.places li, .gap').first()).toBeVisible();
    await page.getByRole('radio', { name: 'Heritage' }).click();
    await expect(page.getByRole('radio', { name: 'Religious' })).toBeVisible();
    await page.getByRole('tab', { name: 'Overview' }).click();
    await page.locator('.panel').getByRole('button', { name: 'Mark as visited' }).click();
    await expect(page.getByText('Bhutan added · 1 of 197')).toBeVisible();
    await waitForSaved(page, 1);
    await page.reload();
    await page.goto('/countries?country=btn');
    await expect(page.locator('.panel').getByRole('button', { name: 'Visited', exact: true })).toHaveAttribute('aria-pressed', 'true');
    // Filter and sort offline
    await page.getByRole('button', { name: 'Close details' }).click();
    await page.getByRole('searchbox', { name: /Filter countries/ }).fill('');
    await page.getByRole('radio', { name: /^Visited/ }).click();
    await expect(page.locator('.country-list li')).toHaveCount(1);
    await page.getByRole('radio', { name: /^All/ }).click();
    await page.getByLabel('Sort').selectOption('pop-desc');
    await expect(page.locator('.country-list li').first()).toContainText('India');
    // China's provinces open offline too.
    await page.goto('/countries?country=chn&tab=provinces');
    await expect(page.getByRole('checkbox', { name: 'Visited Yunnan' })).toBeVisible();
  });

  test('copy, CSV export, backup and restore work offline', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openGlobe(page);
    await expect(page.getByRole('button', { name: 'Ready for offline use' })).toBeVisible({ timeout: 60_000 });
    await context.setOffline(true);
    await page.goto('/countries');
    for (const name of ['Japan', 'Peru']) {
      await page.getByRole('button', { name: `Visited ${name}` }).click();
    }
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Copy (one per line)' }).click();
    await expect(page.getByText('Copied 2 visited countries')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Japan\nPeru');
    const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Visited', exact: true }).click()]);
    expect(csv.suggestedFilename()).toMatch(/^country-tracker-visited-\d{4}-\d{2}-\d{2}\.csv$/);
    const csvText = readFileSync((await csv.path())!, 'utf8');
    expect(csvText).toContain('country_id,country_name,visited,want_to_visit');
    expect(csvText).toContain('jpn,Japan,true,false');
    const [backup] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download backup (JSON)' }).click()]);
    const backupPath = (await backup.path())!;
    expect(JSON.parse(readFileSync(backupPath, 'utf8')).travel).toHaveLength(2);
    // Clear a record, then restore by merge
    await page.goto('/countries');
    await page.getByRole('button', { name: 'Visited Japan' }).click();
    await page.goto('/settings');
    await page.locator('input[type=file]').setInputFiles(backupPath);
    await expect(page.getByRole('region', { name: 'Restore preview' })).toBeVisible();
    await page.getByRole('button', { name: 'Merge' }).click();
    await expect(page.getByText('Backup merged')).toBeVisible();
  });

  test('clearing caches never deletes travel records', async ({ page }) => {
    await openGlobe(page);
    await page.goto('/countries');
    await page.getByRole('button', { name: 'Visited Kenya' }).click();
    await page.evaluate(async () => {
      for (const k of await caches.keys()) await caches.delete(k);
    });
    await page.reload();
    await expect(page.getByRole('button', { name: 'Visited Kenya' })).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('flights', () => {
  // page.route cannot see requests forwarded by a service worker, so the mocked
  // flight-provider tests run with the worker blocked (offline tests above use it).
  test.use({ serviceWorkers: 'block' });

  async function openFlights(page: Page, country = 'fra') {
    await page.route('**/api/flights', async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { ok: true, configured: true, provider: 'searchapi' } });
      return route.fallback();
    });
    await page.goto(`/countries?country=${country}&tab=flights`);
    await expect(page.getByLabel('Origin airport')).toBeEnabled({ timeout: 20_000 });
  }

  test('choose and save a home airport inline without triggering a flight search', async ({ page }) => {
    const posts: string[] = [];
    page.on('request', (r) => { if (r.url().includes('/api/flights') && r.method() === 'POST') posts.push(r.url()); });
    await openFlights(page);
    await page.getByLabel('Origin airport').fill('JFK');
    await page.getByRole('option', { name: /JFK · John F/ }).click();
    await page.getByRole('button', { name: 'Save JFK as home airport' }).click();
    await expect(page.getByText(/JFK is saved as your home airport/)).toBeVisible();
    expect(posts).toHaveLength(0);
    await page.reload();
    await expect(page.locator('.airport-chosen').first()).toContainText('JFK');
    await expect(page.getByText(/Home airport: JFK/)).toBeVisible();
    // Search from a different origin without overwriting the home airport
    await page.getByRole('button', { name: 'Change' }).first().click();
    await page.getByLabel('Origin airport').fill('heathrow');
    await page.getByRole('option', { name: /LHR/ }).click();
    await expect(page.getByText(/Home airport: JFK/)).toBeVisible();
    let body: FlightSearchRequest | null = null;
    await page.route('**/api/flights', async (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { ok: true, configured: true } });
      body = route.request().postDataJSON();
      return route.fulfill({ json: fakeResponse(body!, oneway) });
    });
    await page.getByLabel('Airline alliance').selectOption('oneworld');
    await page.getByRole('radio', { name: 'One way' }).click();
    await page.getByRole('button', { name: 'Find cheapest flights' }).click();
    await expect(page.getByText('Cheapest among searched airports')).toBeVisible();
    expect(body!.origin).toBe('LHR');
    expect(body!.alliance).toBe('oneworld');
    expect(body!.destinations.map((g) => g.label)).toEqual(expect.arrayContaining(['Paris', 'Nice']));
    expect(body!.destinations.find((g) => g.label === 'Paris')!.airports.sort()).toEqual(['CDG', 'ORY']);
    await expect(page.getByText(/not your home airport JFK/)).toBeVisible();
    await page.reload();
    await expect(page.getByText(/Home airport: JFK/)).toBeVisible();
  });

  test('searches without saving a home airport and shows layovers, totals and price scope', async ({ page }) => {
    await openFlights(page);
    await page.getByLabel('Origin airport').fill('JFK');
    await page.getByRole('option', { name: /JFK · John F/ }).click();
    await page.getByRole('radio', { name: 'One way' }).click();
    let body: FlightSearchRequest | null = null;
    await page.route('**/api/flights', async (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { ok: true, configured: true } });
      body = route.request().postDataJSON();
      return route.fulfill({ json: fakeResponse(body!, oneway) });
    });
    await page.getByRole('button', { name: 'Find cheapest flights' }).click();
    await expect(page.getByText('Cheapest among searched airports')).toBeVisible();
    expect(body!.origin).toBe('JFK');
    await page.getByRole('button', { name: 'Inspect itineraries' }).first().click();
    await expect(page.getByText('One-way fare').first()).toBeVisible();
    await page.getByRole('button', { name: 'Flight details, layovers and totals' }).first().click();
    await expect(page.getByText(/Layover 1 h 55 min at Humberto Delgado Airport/)).toBeVisible();
    await expect(page.locator('.totals').first()).toContainText('10 h 5 min');
    await expect(page.getByText('No home airport saved. Saving one is optional.')).toBeVisible();
  });

  test('round trip: provisional price, return selection and booking options', async ({ page }) => {
    await openFlights(page, 'usa');
    await page.getByLabel('Origin airport').fill('PEK');
    await page.getByRole('option', { name: /PEK/ }).click();
    await page.getByRole('radio', { name: 'Round trip' }).click();
    await page.route('**/api/flights', async (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { ok: true, configured: true } });
      const req = route.request().postDataJSON() as FlightSearchRequest;
      if (req.action === 'search') return route.fulfill({ json: fakeResponse(req, roundtrip) });
      if (req.action === 'return') {
        const ret = JSON.parse(JSON.stringify(oneway));
        ret.best_flights[0].price = 3600;
        return route.fulfill({ json: fakeResponse({ ...req, tripType: 'round_trip' }, ret, 'return') });
      }
      const res = fakeResponse(req, { best_flights: [] });
      res.groups[0].bookingOptions = [{ bookWith: 'Korean Air', price: 3600, currency: 'USD', fareType: 'Economy', flightNumbers: [], separateTickets: false, baggage: ['1 free carry-on'], extensions: [], url: 'https://example.com/book' }];
      res.groups[0].status = 'ok';
      return route.fulfill({ json: res });
    });
    await page.getByRole('button', { name: 'Find cheapest flights' }).click();
    await page.getByRole('button', { name: 'Inspect itineraries' }).first().click();
    await expect(page.getByText('Round-trip total, from').first()).toBeVisible();
    await expect(page.getByText('Self-transfer').first()).toBeVisible();
    await expect(page.getByText('Airport change').first()).toBeVisible();
    await page.getByRole('button', { name: 'Flight details, layovers and totals' }).first().click();
    await expect(page.getByText(/Change airports: DFW → DAL/)).toBeVisible();
    await expect(page.getByText(/Operated by Envoy Air/)).toBeVisible();
    await page.getByRole('button', { name: 'Choose return flight' }).first().click();
    await expect(page.getByText('Choose a return flight')).toBeVisible();
    await page.getByRole('button', { name: 'Select this return' }).first().click();
    await expect(page.getByText('Your round trip')).toBeVisible();
    await expect(page.getByText('Booking options')).toBeVisible();
    await expect(page.getByRole('link', { name: /Continue to booking/ })).toHaveAttribute('href', 'https://example.com/book');
  });

  test('missing credentials show filled-in Google Flights links and a copyable summary, without fabricated fares', async ({ page }) => {
    await openFlights(page, 'jpn');
    await page.route('**/api/flights', async (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { ok: true, configured: false } });
      return route.fulfill({ status: 503, json: { ok: false, error: { code: 'CREDENTIALS_MISSING', message: 'Live flight search is not configured on this deployment.' } } });
    });
    await page.getByLabel('Origin airport').fill('SFO');
    await page.getByRole('option', { name: /SFO/ }).click();
    await page.getByRole('button', { name: 'Find cheapest flights' }).click();
    await expect(page.getByText('Live fares aren’t set up on this deployment.').first()).toBeVisible();
    const link = page.getByRole('link', { name: /Open Tokyo in Google Flights/ });
    const href = (await link.getAttribute('href'))!;
    expect(href).toMatch(/^https:\/\/www\.google\.com\/travel\/flights\/search\?tfs=[\w-]+&hl=en&curr=USD$/);
    const tfs = Buffer.from(new URL(href).searchParams.get('tfs')!, 'base64url').toString('latin1');
    for (const code of ['SFO', 'HND', 'NRT']) expect(tfs).toContain(code);
    await expect(page.getByRole('textbox', { name: 'Search summary' })).toHaveValue(/Flights from .*\(SFO\) to Japan/);
    await expect(page.locator('.price')).toHaveCount(0);
    // The server said there's no key: the button now goes straight to Google Flights.
    await expect(page.getByRole('button', { name: 'Search on Google Flights ↗' })).toBeVisible();
  });

  test('without live fares the button opens Google Flights with where from, where to and both dates filled in', async ({ page, context }) => {
    let posts = 0;
    await page.route('**/api/flights', async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { ok: true, configured: false } });
      posts++;
      return route.fulfill({ status: 503, json: { ok: false, error: { code: 'CREDENTIALS_MISSING', message: 'Not configured.' } } });
    });
    // Stand-in for Google Flights, so the test never leaves this machine.
    await context.route('https://www.google.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Google Flights</title>' }));
    await page.goto('/countries?country=jpn&tab=flights');
    await expect(page.getByLabel('Origin airport')).toBeEnabled({ timeout: 20_000 });
    await expect(page.getByText(/Live fares aren’t set up on this deployment, so your search opens in Google Flights/)).toBeVisible();
    await page.getByLabel('Origin airport').fill('SFO');
    await page.getByRole('option', { name: /SFO/ }).click();
    await page.getByLabel('Cabin').selectOption('business');
    const depart = await page.getByLabel('Departure date').inputValue();
    const ret = await page.getByLabel('Return date').inputValue();
    const [tab] = await Promise.all([
      context.waitForEvent('page'),
      page.getByRole('button', { name: 'Search on Google Flights ↗' }).click(),
    ]);
    await tab.waitForLoadState();
    const url = new URL(tab.url());
    expect(url.origin + url.pathname).toBe('https://www.google.com/travel/flights/search');
    expect(url.searchParams.get('curr')).toBe('USD');
    const tfs = Buffer.from(url.searchParams.get('tfs')!, 'base64url');
    const text = tfs.toString('latin1');
    for (const part of ['SFO', 'HND', 'NRT', depart, ret]) expect(text).toContain(part);
    // Round trip (field 19 = 1) in business (field 9 = 3).
    expect(text.endsWith('\x48\x03\x98\x01\x01')).toBe(true);
    expect(posts).toBe(0);
    await expect(page.getByText('Google Flights opened in a new tab with your search.')).toBeVisible();
    await expect(page.getByRole('link', { name: /Open Tokyo in Google Flights/ })).toHaveAttribute('href', /tfs=/);
  });

  test('saved results are labelled with their check time when offline', async ({ page, context }) => {
    await openFlights(page, 'esp');
    await page.getByLabel('Origin airport').fill('JFK');
    await page.getByRole('option', { name: /JFK · John F/ }).click();
    await page.getByRole('radio', { name: 'One way' }).click();
    await page.route('**/api/flights', async (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { ok: true, configured: true } });
      return route.fulfill({ json: fakeResponse(route.request().postDataJSON(), oneway) });
    });
    await page.getByRole('button', { name: 'Find cheapest flights' }).click();
    await expect(page.getByText('Cheapest among searched airports')).toBeVisible();
    await context.setOffline(true);
    await page.getByRole('tab', { name: 'Overview' }).click();
    await page.getByRole('tab', { name: 'Flights' }).click();
    await expect(page.getByText(/You are offline/).first()).toBeVisible();
    await page.getByRole('button', { name: /Saved results · checked/ }).first().click();
    await expect(page.getByText(/These are not current fares or confirmed availability/)).toBeVisible();
  });
});

test('desktop layout uses a side panel @desktop', async ({ page }) => {
  await openGlobe(page);
  await searchCountry(page, 'Kenya');
  await expect(page.locator('.panel.side')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});

test('the cities menu opens clear of the side navigation on desktop @desktop', async ({ page }) => {
  await openGlobe(page);
  await page.getByRole('button', { name: /^Cities on the globe/ }).click();
  const menu = page.getByRole('dialog', { name: 'Cities on the globe' });
  const nav = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())!;
  expect((await menu.boundingBox())!.x).toBeGreaterThanOrEqual(nav.x + nav.width);
  await menu.getByRole('radio', { name: /^Capitals/ }).click();
  await expect(page.getByRole('button', { name: 'Cities on the globe: capitals' })).toBeVisible();
  await expect.poll(() => page.locator('.globe-city.cap').count(), { timeout: 15_000 }).toBeGreaterThan(5);
});

test.describe('paste a list', () => {
  test('pasting a list marks countries visited after review, offline, with undo', async ({ page, context }) => {
    await openGlobe(page);
    await expect(page.getByRole('button', { name: 'Ready for offline use' })).toBeVisible({ timeout: 60_000 });
    await context.setOffline(true);
    await page.goto('/countries');
    await page.getByText('Paste a list of visited countries').click();
    await page.getByLabel('Paste countries you have visited').fill('1. France\nJapan, Peru\nUSA\n🇮🇹 Italy (2019)\nPhillipines\nCongo\nHong Kong\nAtlantis');
    await expect(page.getByRole('heading', { name: 'Ready to mark as visited (5)' })).toBeVisible();
    await expect(page.getByText('Did you mean')).toBeVisible();
    await expect(page.getByText(/Hong Kong is not one of the 197 destinations/)).toBeVisible();
    await expect(page.getByText('“Atlantis”')).toBeVisible();
    // Typo suggestion is pre-selected (6); the ambiguous "Congo" is not until chosen.
    await page.getByRole('combobox').filter({ hasText: 'Skip' }).selectOption('cod');
    await page.getByRole('button', { name: 'Mark 7 countries as visited' }).click();
    await expect(page.getByText('Marked 7 countries as visited')).toBeVisible();
    await expect(page.getByRole('radio', { name: /^Visited/ })).toContainText('7');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('radio', { name: /^Visited/ })).toContainText('0');
  });

  test('overview shows nominal and PPP GDP per capita separately', async ({ page }) => {
    await page.goto('/countries?country=ind');
    await expect(page.getByRole('heading', { name: /^GDP per capita\s*nominal/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /GDP per capita, PPP/ })).toBeVisible();
    await expect(page.locator('section[aria-labelledby="ppp-h"] .stat')).toContainText('Int$');
  });
});

test.describe('sharing', () => {
  async function markVisited(page: Page, names: string[]) {
    await page.goto('/countries');
    for (const n of names) await page.getByRole('button', { name: `Visited ${n}` }).click();
    await waitForSaved(page, names.length);
  }

  test('share link carries only the country set, and identical maps give identical links', async ({ browser }) => {
    const links: string[] = [];
    for (const order of [['Japan', 'Peru', 'Kenya'], ['Kenya', 'Japan', 'Peru']]) {
      const ctx = await browser.newContext({ serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await markVisited(page, order);
      await page.goto('/settings');
      await page.getByRole('button', { name: 'Share my map' }).click();
      const dialog = page.getByRole('dialog', { name: /3 countries visited/ });
      await expect(dialog).toBeVisible();
      const link = await dialog.getByRole('textbox', { name: 'Public link to your map' }).inputValue();
      links.push(link);
      await ctx.close();
    }
    expect(links[0]).toBe(links[1]);
    const url = new URL(links[0]);
    expect(url.pathname).toBe('/shared');
    expect(url.search).toBe('');
    expect(url.hash).toMatch(/^#v1\.[A-Za-z0-9_-]+$/);
  });

  test('opening a shared link shows a read-only map, compares locally and can copy countries', async ({ page }) => {
    await markVisited(page, ['Japan', 'Peru', 'Kenya']);
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Share my map' }).click();
    const link = await page.getByRole('textbox', { name: 'Public link to your map' }).inputValue();
    await page.getByRole('button', { name: 'Close' }).click();
    // The viewer only has Japan; the shared map has three countries.
    await page.goto('/countries');
    await page.getByRole('button', { name: 'Visited Peru' }).click();
    await page.getByRole('button', { name: 'Visited Kenya' }).click();
    await page.waitForTimeout(300);
    await page.goto(link);
    await expect(page.getByRole('heading', { name: '3 countries visited' })).toBeVisible();
    await expect(page.locator('.country-chips')).toContainText('Kenya');
    await expect(page.locator('.compare-stats')).toContainText('1visited by both of you');
    await page.getByRole('button', { name: 'Add 2 to my visited countries' }).click();
    await expect(page.getByText('Added 2 countries to your map')).toBeVisible();
    await expect(page.getByText(/Your map matches this one exactly/)).toBeVisible();
  });

  test('invalid shared links explain the problem', async ({ page }) => {
    await page.goto('/shared#v9.AAAA');
    await expect(page.getByText(/newer version of the app/)).toBeVisible();
    await page.goto('/shared');
    await expect(page.getByText(/has no map in it/)).toBeVisible();
  });
});

test.describe('China’s provinces and cities', () => {
  test('a Provinces tab ticks off provinces and cities; a city ticks its province and China; it survives a reload and undoes in one step', async ({ page }) => {
    await page.goto('/?country=chn');
    const panel = page.locator('.panel');
    await expect(panel.getByRole('tab')).toHaveText(['Overview', 'Provinces', 'Explore', 'Flights']);
    const tabs = await panel.getByRole('tab').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(tabs).size, 'the four tabs share one row').toBe(1);
    await panel.getByRole('tab', { name: 'Provinces' }).click();
    await expect(page).toHaveURL(/tab=provinces/);
    const progress = panel.locator('.pv-progress');
    await expect(progress).toContainText('0 of 33 provinces');
    await expect(progress).toContainText('0 of 372 cities');
    await expect(panel.getByRole('checkbox', { name: /^Visited / })).toHaveCount(33);

    await panel.getByRole('button', { name: /^Sichuan/ }).click();
    const chengdu = panel.getByRole('checkbox', { name: 'Visited Chengdu' });
    await expect(panel.getByRole('list', { name: 'Cities in Sichuan' }).getByRole('checkbox')).toHaveCount(21);
    await chengdu.click();
    await expect(chengdu).toHaveAttribute('aria-checked', 'true');
    await expect(panel.getByRole('checkbox', { name: 'Visited Sichuan' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText('Chengdu visited · 1 of 21 in Sichuan · China marked as visited')).toBeVisible();
    await expect(panel.locator('.panel-status').first()).toHaveText('Visited');
    await panel.getByRole('checkbox', { name: 'Visited Beijing' }).click();
    await expect(progress).toContainText('2 of 33 provinces');
    await expect(progress).toContainText('2 of 372 cities');
    // The globe shades the two visited provinces.
    await expect(page.locator('.globe-wrap').first()).toHaveAttribute('data-provinces', '2', { timeout: 15_000 });
    await waitForSaved(page, 4); // China, Sichuan, Chengdu, Beijing

    await page.reload();
    await expect(page.getByRole('tab', { name: 'Provinces' })).toHaveAttribute('aria-selected', 'true');
    await expect(progress).toContainText('2 of 33 provinces');
    // Unticking a province clears its cities; Undo brings both back.
    await panel.getByRole('checkbox', { name: 'Visited Sichuan' }).click();
    await expect(page.getByText('Sichuan and its 1 city removed')).toBeVisible();
    await expect(progress).toContainText('1 of 33 provinces');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(progress).toContainText('2 of 33 provinces');
    await panel.getByRole('button', { name: /^Sichuan/ }).click();
    await expect(chengdu).toHaveAttribute('aria-checked', 'true');

    // Search finds cities by English name without the apostrophe, or by Chinese name.
    const search = panel.getByRole('searchbox', { name: 'Find a province or city' });
    await search.fill('xian');
    await expect(panel.getByRole('list', { name: 'Matching cities' }).getByRole('checkbox').first()).toHaveAccessibleName("Visited Xi'an");
    await search.fill('桂林');
    await expect(panel.getByRole('list', { name: 'Matching cities' }).getByRole('listitem')).toHaveCount(1);
    await expect(panel.getByRole('list', { name: 'Matching cities' })).toContainText('Guangxi');
  });

  test('the United States has a States tab: 50 states, then D.C. and the territories; a state ticks the country', async ({ page }) => {
    await page.goto('/?country=usa&tab=states');
    const panel = page.locator('.panel');
    await expect(panel.getByRole('tab')).toHaveText(['Overview', 'States', 'Explore', 'Flights']);
    await expect(panel.getByRole('tab', { name: 'States' })).toHaveAttribute('aria-selected', 'true');
    const progress = panel.locator('.pv-progress');
    await expect(progress).toContainText('0 of 50 states');
    await expect(progress).toContainText('0 of 6 D.C. and territories');
    const states = panel.getByRole('list', { name: 'States' });
    await expect(states.getByRole('checkbox')).toHaveCount(50);
    await expect(states.getByRole('listitem').filter({ hasText: 'California' })).toContainText('capital Sacramento');
    const others = panel.getByRole('list', { name: 'D.C. and territories' });
    await expect(others.getByRole('checkbox')).toHaveCount(6);
    await expect(others.getByRole('checkbox').first()).toHaveAccessibleName('Visited Washington, D.C.');
    // No city lists in the States tab.
    await expect(panel.getByRole('button', { name: /^California/ })).toHaveCount(0);

    await panel.getByRole('checkbox', { name: 'Visited California' }).click();
    await expect(page.getByText('California visited · 1 of 50 states · United States marked as visited')).toBeVisible();
    await expect(panel.locator('.panel-status').first()).toHaveText('Visited');
    await others.getByRole('checkbox', { name: 'Visited Puerto Rico' }).click();
    await expect(progress).toContainText('1 of 50 states');
    await expect(progress).toContainText('1 of 6 D.C. and territories');
    const search = panel.getByRole('searchbox', { name: 'Find a state' });
    await search.fill('new');
    await expect(panel.getByRole('list', { name: 'Matching states' }).getByRole('checkbox')).toHaveCount(4);
    await search.fill('');
    // The globe shades California (Puerto Rico is drawn as a territory).
    await expect(page.locator('.globe-wrap').first()).toHaveAttribute('data-provinces', '1', { timeout: 15_000 });
    await waitForSaved(page, 3); // United States, California, Puerto Rico
    await page.reload();
    await expect(progress).toContainText('1 of 50 states');
    await expect(panel.getByRole('checkbox', { name: 'Visited Puerto Rico' })).toHaveAttribute('aria-checked', 'true');
  });

  test('countries without provinces have no Provinces tab, even from a link', async ({ page }) => {
    await page.goto('/countries?country=jpn&tab=provinces');
    await expect(page.getByRole('tab')).toHaveText(['Overview', 'Explore', 'Flights']);
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  });
});

test.describe('province and state names on the globe', () => {
  const view = (page: Page, lat: number, lng: number, altitude: number) =>
    page.evaluate((v) => (window as unknown as { __countryTracker: { setPointOfView: (pov: object) => void } }).__countryTracker.setPointOfView(v), { lat, lng, altitude });

  test('zoomed in on China, its name gives way to province names and faint borders; small ones and Chinese names come closer', async ({ page }) => {
    await openGlobe(page);
    await page.getByRole('button', { name: 'Country names' }).click();
    const wrap = page.locator('.globe-wrap').first();
    const names = page.locator('.globe-label.gp');
    const china = page.locator('.globe-label:not(.gp)', { hasText: /^China$/ });
    await view(page, 34, 100, 2.6);
    await expect(china).toHaveCount(1);
    await expect(names).toHaveCount(0);
    await expect(wrap).not.toHaveAttribute('data-zoomed', /chn/);

    await view(page, 34, 100, 1.5);
    await expect(wrap).toHaveAttribute('data-zoomed', 'chn');
    // Borders are drawn though nothing is ticked yet.
    await expect(wrap).toHaveAttribute('data-provinces', '0');
    await expect(names.filter({ hasText: /^Qinghai$/ })).toHaveCount(1);
    await expect(names.filter({ hasText: /^Tibet$/ })).toHaveCount(1);
    await expect(china).toHaveCount(0);
    await expect(names.first()).toHaveCSS('text-transform', 'uppercase');
    await expect(page.locator('[data-place="CN-SH"]')).toHaveCount(0);
    await expect(names.locator('small')).toHaveCount(0);
    // Names never overlap.
    const boxes = await page.locator('.globe-label').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]; const b = boxes[j];
      expect(a.x < b.x + b.w - 1 && a.x + a.w - 1 > b.x && a.y < b.y + b.h - 1 && a.y + a.h - 1 > b.y, `labels ${i} and ${j} overlap`).toBe(false);
    }

    // Closer: Shanghai gets its name, with the Chinese name underneath.
    await view(page, 31.1, 121.4, 0.4);
    await expect(page.locator('[data-place="CN-SH"]')).toHaveText('Shanghai上海');
    await expect(page.locator('[data-place="CN-SH"] small')).toHaveText('上海');
    // Zoomed back out: just "China" again.
    await view(page, 34, 100, 2.6);
    await expect(china).toHaveCount(1);
    await expect(names).toHaveCount(0);
  });

  test('names move within their state when the usual spot is taken or off screen; touch leaves no pop-up behind', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await openGlobe(page);
    await page.getByRole('button', { name: 'Country names' }).click();
    await view(page, 34.8, -103.17, 1.175);
    // Off the left edge: California, Washington. Beside a bigger neighbour: Arizona, Missouri, Arkansas, North Dakota.
    for (const id of ['US-CA', 'US-WA', 'US-AZ', 'US-MO', 'US-AR', 'US-ND', 'US-MN', 'US-NM', 'US-TX']) {
      await expect(page.locator(`[data-place="${id}"]`), id).toHaveCount(1, { timeout: 15_000 });
    }
    const boxes = await page.locator('.globe-label').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { n: e.textContent, x: r.x, y: r.y, w: r.width, h: r.height }; }));
    for (const b of boxes) expect(b.x >= 0 && b.x + b.w <= 393, `${b.n} is on screen`).toBe(true);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]; const b = boxes[j];
      expect(a.x < b.x + b.w - 1 && a.x + a.w - 1 > b.x && a.y < b.y + b.h - 1 && a.y + a.h - 1 > b.y, `${a.n} and ${b.n} overlap`).toBe(false);
    }
    await page.mouse.move(200, 400);
    await page.waitForTimeout(600);
    await expect(page.locator('.globe-tip')).toHaveCount(0);
  });

  test('no doubled names: Beijing’s star replaces its province name; visited provinces and states are named in green', async ({ page }) => {
    await page.goto('/?country=usa&tab=states');
    await page.locator('.panel').getByRole('checkbox', { name: 'Visited Texas' }).click();
    await waitForSaved(page, 2);
    await openGlobe(page);
    await page.getByRole('button', { name: 'Country names' }).click();
    await view(page, 39.95, 116.39, 0.4);
    const beijing = page.locator('[data-place="CN-BJ"]');
    await expect(beijing).toHaveCount(1);
    await page.getByRole('button', { name: /^Cities on the globe/ }).click();
    await page.getByRole('dialog', { name: 'Cities on the globe' }).getByRole('radio', { name: /^Capitals/ }).click();
    await expect(page.locator('.globe-city.cap[data-city="Beijing"]')).toHaveCount(1, { timeout: 15_000 });
    await expect(beijing).toHaveCount(0);

    await view(page, 34, -99, 1.2);
    await expect(page.locator('.globe-wrap').first()).toHaveAttribute('data-zoomed', 'usa');
    await expect(page.locator('[data-place="US-TX"]')).toHaveClass(/\bon\b/);
    await expect(page.locator('[data-place="US-OK"]')).not.toHaveClass(/\bon\b/);
  });
});

test.describe('first run and the country sheet', () => {
  test('first run asks where you have been, offers search and paste, and retires after the first country', async ({ page }) => {
    await openGlobe(page);
    const intro = page.getByRole('region', { name: 'Where have you been?' });
    await expect(intro).toBeVisible();
    await expect(intro).toContainText('Your map stays on this device.');
    // The progress chip waits until there is progress to show.
    await expect(page.locator('.summary')).toHaveCount(0);
    await intro.getByRole('button', { name: 'Find a country' }).click();
    await expect(page.getByRole('combobox', { name: 'Search countries' })).toBeFocused();
    await intro.getByRole('button', { name: 'Paste your list' }).click();
    await expect(page).toHaveURL(/\/countries$/);
    await expect(page.getByLabel('Paste countries you have visited')).toBeVisible();
    await page.getByRole('link', { name: 'Globe' }).click();
    await searchCountry(page, 'Peru');
    await page.locator('.panel').getByRole('button', { name: 'Mark as visited' }).click();
    await expect(page.getByText('Peru added · 1 of 197')).toBeVisible();
    await page.locator('.panel').getByRole('button', { name: 'Visited', exact: true }).click();
    await page.getByRole('button', { name: 'Close details' }).click();
    // Un-marking the only country does not bring the intro back.
    await expect(intro).toHaveCount(0);
    await page.reload();
    await page.waitForFunction(() => !!(window as unknown as { __countryTracker?: unknown }).__countryTracker);
    await expect(page.locator('.summary')).toContainText('0/197');
    await expect(intro).toHaveCount(0);
  });

  test('the intro can be dismissed for good without marking anything', async ({ page }) => {
    await openGlobe(page);
    await page.getByRole('button', { name: 'Hide the introduction' }).click();
    await expect(page.getByRole('region', { name: 'Where have you been?' })).toHaveCount(0);
    await page.reload();
    await page.waitForFunction(() => !!(window as unknown as { __countryTracker?: unknown }).__countryTracker);
    await expect(page.locator('.summary')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Where have you been?' })).toHaveCount(0);
  });

  test('country sheet: one main action, three tabs, Explore holds Sights and Heritage', async ({ page }) => {
    await page.goto('/countries?country=jpn');
    const panel = page.locator('.panel');
    await expect(panel.getByRole('heading', { name: 'Japan' })).toBeVisible();
    await expect(panel.locator('.panel-meta')).toContainText(/\d+(\.\d)? million people\s*·\s*Not visited/);
    await expect(panel.getByRole('tab')).toHaveText(['Overview', 'Explore', 'Flights']);
    // Codes card is gone; key facts read as rows.
    await expect(panel.getByText('Codes')).toHaveCount(0);
    await expect(panel.locator('.facts')).toContainText('Capital');
    const main = panel.getByRole('button', { name: 'Mark as visited' });
    await expect(main).toHaveAttribute('aria-pressed', 'false');
    await main.click();
    await expect(panel.getByRole('button', { name: 'Visited', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.getByRole('button', { name: 'Want to return' })).toBeVisible();
    await expect(panel.locator('.panel-status')).toHaveText('Visited');
    await panel.getByRole('tab', { name: 'Explore' }).click();
    await expect(panel.getByRole('radio', { name: 'Sights' })).toHaveAttribute('aria-checked', 'true');
    await expect(page).toHaveURL(/tab=sights/);
    await panel.getByRole('radio', { name: 'Heritage' }).click();
    await expect(page).toHaveURL(/tab=heritage/);
    await panel.getByRole('tab', { name: 'Overview' }).click();
    await panel.getByRole('tab', { name: 'Explore' }).click();
    // Explore reopens where you left it.
    await expect(panel.getByRole('radio', { name: 'Heritage' })).toHaveAttribute('aria-checked', 'true');
  });

  test('old links to the attractions and history tabs still open the right view', async ({ page }) => {
    await page.goto('/countries?country=ita&tab=history');
    await expect(page.getByRole('tab', { name: 'Explore' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('radio', { name: 'Heritage' })).toHaveAttribute('aria-checked', 'true');
    await page.goto('/countries?country=ita&tab=attractions');
    await expect(page.getByRole('radio', { name: 'Sights' })).toHaveAttribute('aria-checked', 'true');
  });

  test('a chosen country opens a full-screen page that scrolls as one; the globe stays still', async ({ page }) => {
    test.slow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openGlobe(page);
    await page.getByRole('button', { name: 'Hide the introduction' }).click();
    await searchCountry(page, 'Japan');
    const panel = page.locator('.panel.sheet');
    const scroller = panel.locator('.panel-scroll');
    await expect(panel.getByRole('heading', { name: 'Japan' })).toBeVisible();
    // Full screen: from the top of the screen down to the navigation bar.
    const vp = page.viewportSize()!;
    const navTop = (await page.locator('.bottom-nav').boundingBox())!.y;
    const pb = (await panel.boundingBox())!;
    expect(pb.y).toBe(0);
    expect(Math.abs(pb.y + pb.height - navTop)).toBeLessThan(2);
    expect(pb.width).toBe(vp.width);
    await page.waitForTimeout(800);
    const before = await pov(page);

    // A real finger swipe scrolls the country's information, header included.
    const facts = (await panel.locator('.facts').boundingBox())!;
    await swipe(page, { x: 200, y: facts.y + 300 }, { x: 200, y: facts.y - 150 });
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(200);
    // The close button and the tabs stay pinned at the top; the bar shows the name.
    const bar = panel.locator('.panel-bar');
    await expect(bar).toHaveClass(/compact/);
    await expect(bar.locator('.panel-bar-title')).toHaveText(/Japan/);
    await expect(panel.getByRole('button', { name: 'Close details' })).toBeInViewport();
    const barH = (await bar.boundingBox())!.height;
    const tabsTop = async () => (await panel.locator('.tabs').boundingBox())!.y;
    expect(Math.abs((await tabsTop()) - barH)).toBeLessThan(2);
    // Switching tabs while they're pinned starts the new tab at its top, tabs still pinned.
    await panel.getByRole('tab', { name: 'Explore' }).click();
    await expect(panel.getByRole('radio', { name: 'Sights' })).toBeInViewport();
    expect(Math.abs((await tabsTop()) - barH)).toBeLessThan(2);
    // Nothing behind the page moved.
    expect(same(await pov(page), before)).toBe(true);
    expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);

    // "Show on globe" shrinks the page to a small bar so the globe is visible; Details reopens it.
    await panel.getByRole('tab', { name: 'Overview' }).click();
    await scroller.evaluate((el) => el.scrollTo({ top: 0 }));
    await panel.getByRole('button', { name: 'Show on globe' }).click();
    const mini = page.locator('.panel.minimised');
    await expect(mini.getByRole('heading', { name: 'Japan' })).toBeVisible();
    expect((await mini.boundingBox())!.height).toBeLessThan(110);
    await mini.getByRole('button', { name: 'Details', exact: true }).click();
    await expect(page.locator('.panel.sheet:not(.minimised)')).toBeVisible();
    await expect(page.locator('.panel .facts')).toContainText('Capital');
    await page.getByRole('button', { name: 'Close details' }).click();
    await expect(page.locator('.panel')).toHaveCount(0);
  });

  test('the country sheet is ivory with dark 16px text; tab screens share the globe\'s midnight', async ({ page }) => {
    await page.goto('/countries?country=jpn');
    const look = (sel: string) => page.locator(sel).first().evaluate((el) => {
      const cs = getComputedStyle(el);
      return { bg: cs.backgroundColor, color: cs.color, size: cs.fontSize };
    });
    expect(await look('.panel')).toMatchObject({ bg: 'rgb(245, 241, 232)', color: 'rgb(29, 38, 43)' });
    expect((await look('.facts dd')).size).toBe('16px');
    // Countries and Settings use the globe's midnight so switching tabs doesn't flash.
    expect(await look('.screen-wrap')).toMatchObject({ bg: 'rgb(11, 17, 24)', color: 'rgb(245, 241, 232)' });
    await page.goto('/settings');
    expect(await look('.screen-wrap')).toMatchObject({ bg: 'rgb(11, 17, 24)' });
    expect((await look('.bottom-nav')).bg).toBe('rgb(11, 17, 24)');
  });
});

test.describe('country page colour', () => {
  test('Settings › Display › Country pages switches the sheet between ivory, dark and the device setting', async ({ page }) => {
    const look = () => page.locator('.panel').evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color }));
    const IVORY = { bg: 'rgb(245, 241, 232)', color: 'rgb(29, 38, 43)' };
    const SLATE = { bg: 'rgb(17, 26, 35)', color: 'rgb(245, 241, 232)' };
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/settings');
    const pages = page.getByRole('group', { name: 'Country pages' });
    // Ivory stays the default, even on a device in dark mode.
    await expect(pages.getByRole('radio', { name: 'Light' })).toBeChecked();
    await pages.getByRole('radio', { name: 'Dark' }).check();
    await page.waitForTimeout(300);
    await page.reload();
    await expect(pages.getByRole('radio', { name: 'Dark' })).toBeChecked();
    await page.goto('/countries?country=jpn');
    await expect(page.locator('.panel')).toHaveClass(/slate/);
    expect(await look()).toEqual(SLATE);
    await expect(page.locator('.panel .facts')).toContainText('Capital');

    await page.goto('/settings');
    await pages.getByRole('radio', { name: 'Auto' }).check();
    await page.waitForTimeout(300);
    await page.goto('/countries?country=jpn');
    expect(await look()).toEqual(SLATE);
    // Auto follows the device as it changes.
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('.panel')).toHaveClass(/ivory/);
    expect(await look()).toEqual(IVORY);
  });
});

test.describe('passport and entry requirements', () => {
  test('a passport chosen in Settings shows each country\'s entry requirement, and can be changed or cleared', async ({ page }) => {
    await page.goto('/settings');
    const select = page.getByLabel('Passport nationality');
    await expect(select).toBeEnabled();
    await select.selectOption('usa');
    await expect(page.getByText('Passport saved: United States')).toBeVisible();
    const cases: [string, RegExp][] = [
      ['gbr', /^Entry requirement: eTA/],
      ['ind', /^Entry requirement: eVisa/],
      ['khm', /^Entry requirement: Visa on arrival/],
      ['chn', /^Entry requirement: Visa required/],
      ['jpn', /^Entry requirement: Visa-free · 90 days/],
    ];
    for (const [id, re] of cases) {
      await page.goto(`/countries?country=${id}`);
      const line = page.locator('.panel .panel-visa');
      await expect(line).toHaveText(re);
      await expect(line).toContainText('United States passport');
    }
    // The Overview explains it and says where it comes from.
    const section = page.getByRole('region', { name: /Entry requirements/ });
    await expect(section).toContainText('Stay up to 90 days without a visa.');
    await expect(section).toContainText(/Passport Index data, updated \d{1,2} \w{3} \d{4}/);
    await page.goto('/countries?country=usa');
    await expect(page.locator('.panel .panel-visa')).toHaveText(/Your passport country$/);
    // "Change passport" goes to the setting; the choice survives a reload.
    await page.goto('/countries?country=jpn');
    await page.getByRole('link', { name: 'Change passport' }).click();
    await expect(page).toHaveURL(/\/settings#passport$/);
    await expect(page.getByLabel('Passport nationality')).toBeFocused();
    await page.reload();
    await expect(page.getByLabel('Passport nationality')).toHaveValue('usa');
    await page.getByLabel('Passport nationality').selectOption('');
    await expect(page.getByText('Passport cleared')).toBeVisible();
    await page.goto('/countries?country=gbr');
    await expect(page.locator('.panel .panel-visa')).toHaveCount(0);
    await expect(page.getByRole('region', { name: /Entry requirements/ })).toContainText('Choose your passport');
  });

  test('without a passport the sheet offers a picker that works offline', async ({ page, context }) => {
    await openGlobe(page);
    await expect(page.getByRole('button', { name: 'Ready for offline use' })).toBeVisible({ timeout: 60_000 });
    await context.setOffline(true);
    await page.goto('/countries?country=tha');
    await expect(page.locator('.panel .panel-visa')).toHaveCount(0);
    await page.getByLabel('Your passport').selectOption('deu');
    await expect(page.locator('.panel .panel-visa')).toHaveText(/Visa-free · 60 days\s*Germany passport/);
    await page.goto('/countries?country=khm');
    await expect(page.locator('.panel .panel-visa')).toContainText('Visa on arrival');
  });
});

test.describe('share placement, country names and share image', () => {
  test('sharing lives in Settings, not on the globe or Countries screens', async ({ page }) => {
    await openGlobe(page);
    await expect(page.getByRole('button', { name: /share/i })).toHaveCount(0);
    await page.goto('/countries');
    await expect(page.getByRole('button', { name: /share/i })).toHaveCount(0);
    await page.goto('/settings');
    await expect(page.getByRole('button', { name: 'Share my map' })).toBeVisible();
  });

  test('country names toggle shows and hides labels and is remembered', async ({ page }) => {
    await openGlobe(page);
    const toggle = page.getByRole('button', { name: 'Country names' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.globe-label')).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => page.locator('.globe-label').count()).toBeGreaterThan(5);
    // Labels never overlap each other.
    const boxes = await page.locator('.globe-label').evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null && getComputedStyle(e.parentElement ?? e).display !== 'none').map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]; const b = boxes[j];
      const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
      expect(overlap, `labels ${i} and ${j} overlap`).toBe(false);
    }
    await page.reload();
    await page.waitForFunction(() => !!(window as unknown as { __countryTracker?: unknown }).__countryTracker);
    await expect(page.getByRole('button', { name: 'Country names' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Country names' }).click();
    await expect(page.locator('.globe-label')).toHaveCount(0);
  });

  test('cities on the globe: capitals, then biggest cities, remembered after reload; the Overview lists them', async ({ page }) => {
    await openGlobe(page);
    const button = page.getByRole('button', { name: /^Cities on the globe/ });
    await expect(button).toHaveAccessibleName('Cities on the globe: off');
    await expect(page.locator('.globe-city')).toHaveCount(0);
    await button.click();
    const menu = page.getByRole('dialog', { name: 'Cities on the globe' });
    await expect(menu.getByRole('radio')).toHaveCount(3);
    await expect(menu.getByRole('radio', { name: /^Off/ })).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(button).toBeFocused();

    await button.click();
    await menu.getByRole('radio', { name: /^Capitals/ }).click();
    await expect(menu).toHaveCount(0);
    await expect(button).toHaveAccessibleName('Cities on the globe: capitals');
    await expect.poll(() => page.locator('.globe-city.cap').count(), { timeout: 15_000 }).toBeGreaterThan(5);
    await expect(page.locator('.globe-city:not(.cap):not(.seat)')).toHaveCount(0);
    // With country names on too, no two names on the globe overlap.
    await page.getByRole('button', { name: 'Country names' }).click();
    await expect.poll(() => page.locator('.globe-label').count()).toBeGreaterThan(5);
    await page.waitForTimeout(400);
    const boxes = await page.locator('.globe-label, .globe-city span').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]; const b = boxes[j];
      expect(a.x < b.x + b.w - 1 && a.x + a.w - 1 > b.x && a.y < b.y + b.h - 1 && a.y + a.h - 1 > b.y, `labels ${i} and ${j} overlap`).toBe(false);
    }
    await page.getByRole('button', { name: 'Country names' }).click();

    await button.click();
    await page.getByRole('radio', { name: /^Biggest cities/ }).click();
    await expect(button).toHaveAccessibleName('Cities on the globe: biggest cities');
    await expect.poll(() => page.locator('.globe-city:not(.cap):not(.seat)').count(), { timeout: 15_000 }).toBeGreaterThan(0);
    await page.reload();
    await page.waitForFunction(() => !!(window as unknown as { __countryTracker?: unknown }).__countryTracker);
    await expect(page.getByRole('button', { name: 'Cities on the globe: biggest cities' })).toBeVisible();
    await expect.poll(() => page.locator('.globe-city').count(), { timeout: 15_000 }).toBeGreaterThan(5);

    // Overview: the biggest cities, with a capital outside them added below.
    await page.goto('/countries?country=aus');
    const aus = page.getByRole('region', { name: 'Biggest cities' });
    await expect(aus.getByRole('listitem')).toHaveCount(5);
    await expect(aus.getByRole('listitem').first()).toContainText('Sydney');
    await expect(aus).toContainText(/Canberra · capital · \d+(st|nd|rd|th) biggest city · [\d,]+/);
    await expect(aus).toContainText('GeoNames (CC BY 4.0) and Wikidata (CC0)');
    await page.goto('/countries?country=ind');
    await expect(page.getByRole('region', { name: 'Biggest cities' })).toContainText('New Delhi · capital · part of Delhi');
    await page.goto('/countries?country=nld');
    await expect(page.getByRole('region', { name: 'Biggest cities' }).getByRole('listitem').nth(1)).toContainText(/Rotterdam|The Hague/);
    await expect(page.getByRole('region', { name: 'Biggest cities' }).getByRole('listitem').filter({ hasText: 'The Hague' })).toContainText('seat of government');
  });

  test('compact summary chip opens details, and globe controls stay small', async ({ page }) => {
    await page.goto('/countries');
    for (const n of ['Japan', 'Peru', 'Kenya']) await page.getByRole('button', { name: `Visited ${n}` }).click();
    await waitForSaved(page, 3);
    await openGlobe(page);
    const chip = page.locator('.summary');
    await expect(chip).toContainText('3/197');
    expect((await chip.boundingBox())!.height).toBeLessThanOrEqual(44);
    expect((await page.locator('.globe-controls').boundingBox())!.height).toBeLessThan(140);
    // Names toggle sits beside the chip, not in the zoom controls.
    await expect(page.locator('.globe-controls').getByRole('button', { name: 'Country names' })).toHaveCount(0);
    await expect(page.locator('.summary-row').getByRole('button', { name: 'Country names' })).toBeVisible();
    await chip.click();
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    const details = page.getByRole('region', { name: 'Travel details' });
    await expect(details).toContainText('1.5%');
    await expect(details.locator('.sp-regions li', { hasText: 'Africa' })).toContainText('1/54');
    await expect(details.locator('.sp-regions li', { hasText: 'Asia' })).toContainText('1/49');
    await page.keyboard.press('Escape');
    await expect(details).toHaveCount(0);
  });

  test('offline status is a small dot on the globe that explains itself when tapped', async ({ page, context }) => {
    await openGlobe(page);
    const dot = page.locator('.globe-top').getByRole('button', { name: 'Ready for offline use' });
    await expect(dot).toBeVisible({ timeout: 60_000 });
    const box = (await dot.boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(36);
    await expect(page.locator('.globe-top .pill')).toHaveCount(0);
    await dot.click();
    await expect(page.locator('#offline-details')).toContainText('works without internet');
    await page.keyboard.press('Escape');
    await expect(page.locator('#offline-details')).toHaveCount(0);
    await context.setOffline(true);
    await expect(page.locator('.globe-top').getByRole('button', { name: 'Offline' })).toBeVisible();
    await context.setOffline(false);
    // Settings still spells the status out.
    await page.goto('/settings');
    await expect(page.locator('.settings .pill.ok')).toHaveText('Ready for offline use');
  });

  test('settings shows the release version from package.json', async ({ page }) => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
    const shown = pkg.version.replace(/\.0$/, '');
    expect(shown).toMatch(/^\d+\.\d+(\.\d+)?$/);
    await page.goto('/settings');
    await expect(page.getByText(new RegExp(`^App ${shown.replace(/\./g, '\\.')} · built`))).toBeVisible();
  });

  test('settings ends with the FOSS notice linking to the source code', async ({ page }) => {
    await page.goto('/settings');
    const foss = page.getByRole('region', { name: 'Free and open source' });
    await expect(page.locator('.settings > section').last()).toHaveAttribute('aria-labelledby', 'foss-h');
    await expect(foss).toContainText('MIT License');
    const code = foss.getByRole('link', { name: 'View the code on GitHub' });
    await expect(code).toHaveAttribute('href', 'https://github.com/armsofchina/countriesbeen');
    await expect(code).toHaveAttribute('target', '_blank');
    await expect(foss.getByRole('link', { name: 'Fork and remix' })).toHaveAttribute('href', 'https://github.com/armsofchina/countriesbeen/fork');
    await expect(foss.getByRole('link', { name: 'MIT License' })).toHaveAttribute('href', 'https://github.com/armsofchina/countriesbeen/blob/main/LICENSE');
  });

  test('share as image produces a 1080×1350 PNG on the device', async ({ page }) => {
    await page.goto('/countries');
    for (const n of ['Japan', 'Peru', 'Kenya']) await page.getByRole('button', { name: `Visited ${n}` }).click();
    await waitForSaved(page, 3);
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Share my map' }).click();
    const img = page.getByRole('img', { name: /Image of your travel map: 3 countries visited/ });
    await expect(img).toBeVisible();
    expect(await img.evaluate((el) => [(el as HTMLImageElement).naturalWidth, (el as HTMLImageElement).naturalHeight])).toEqual([1080, 1350]);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download PNG' }).click()]);
    expect(dl.suggestedFilename()).toMatch(/^country-tracker-map-\d{4}-\d{2}-\d{2}\.png$/);
    const bytes = readFileSync((await dl.path())!);
    expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });
});

test.describe('sync across devices (Nostr)', () => {
  let relay: MockRelay;
  test.beforeEach(async () => { relay = await startMockRelay(); });
  test.afterEach(async () => { await relay.close(); });

  /** Point this device at the local test relay only (before signing in, so no public relay is contacted). */
  async function useTestRelay(page: Page) {
    await page.goto('/settings');
    const relays = page.locator('#sync details.relays');
    await relays.locator('summary').click();
    await relays.getByLabel('Add a relay').fill(relay.url);
    await relays.getByRole('button', { name: 'Add' }).click();
    for (const d of ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net']) await relays.getByRole('button', { name: `Remove ${d}` }).click();
    await expect(relays.locator('summary')).toHaveText('Relays (1)');
  }
  const syncLine = (page: Page) => page.locator('#sync .sync-line');
  const syncEvents = () => relay.events().filter((e) => e.kind === 30078);
  const readDoc = (sk: Uint8Array) => {
    const ev = syncEvents()[0];
    return ev ? JSON.parse(nip44Decrypt(ev.content, getConversationKey(sk, getPublicKey(sk)))) : null;
  };
  const visitedToggle = (page: Page, name: string) => page.getByRole('button', { name: `Visited ${name}` });

  test('a new sync key carries countries, passport and home airport to another device, both ways, encrypted', async ({ page, browser }) => {
    // Device A creates the account.
    await useTestRelay(page);
    await page.getByRole('button', { name: 'Create a sync key' }).click();
    const nsec = (await page.getByLabel('Secret key').first().textContent())!.trim();
    expect(nsec).toMatch(/^nsec1[0-9a-z]{58}$/);
    await expect(page.getByRole('button', { name: 'Start syncing' })).toBeDisabled();
    await page.getByLabel('I’ve saved my secret key somewhere safe').check();
    await page.getByRole('button', { name: 'Start syncing' }).click();
    await expect(page.getByText('Signed in · 0 visited, 0 want to visit')).toBeVisible();
    await expect(syncLine(page)).toContainText('Synced');
    await expect(page.locator('#sync')).toContainText('a key on this device');

    await page.getByLabel('Passport nationality').selectOption('gbr');
    await page.getByLabel('Home airport').fill('LHR');
    await page.getByRole('option', { name: /LHR/ }).first().click();
    await page.getByRole('button', { name: 'Save LHR as home airport' }).click();
    await expect(page.getByText(/Saved: .*\(LHR\)/)).toBeVisible();
    // Move within the app (no reload), as people do; sync keeps running in the background.
    await page.getByRole('link', { name: 'Countries' }).click();
    await visitedToggle(page, 'Japan').click();
    await page.getByRole('button', { name: 'Want to visit Peru' }).click();
    // The relay holds one encrypted, addressable event with an opaque label and nothing readable.
    const skA = decode(nsec as `nsec1${string}`).data;
    await expect.poll(() => { const d = readDoc(skA); return [d?.travel?.jpn?.v, d?.travel?.per?.w, d?.prefs?.passport?.v, d?.prefs?.homeAirport?.v?.iata]; }, { timeout: 15_000 })
      .toEqual([true, true, 'gbr', 'LHR']);
    const ev = syncEvents()[0];
    expect(syncEvents()).toHaveLength(1);
    expect(ev.tags).toEqual([['d', expect.stringMatching(/^[0-9a-f]{64}$/)]]);
    // NIP-44 v2 payload (base64, version byte 2). Plaintext markers use quotes or hyphens, which base64 can't produce by chance.
    expect(ev.content).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(Buffer.from(ev.content, 'base64')[0]).toBe(2);
    for (const leak of ['"jpn"', '"gbr"', '"LHR"', '"travel"', 'country-tracker']) expect(ev.content).not.toContain(leak);

    // Device B signs in with the nsec and gets everything.
    const ctxB = await browser.newContext({ serviceWorkers: 'block' });
    const b = await ctxB.newPage();
    await b.goto('/countries');
    await b.getByRole('button', { name: 'Visited Kenya' }).click();
    await useTestRelay(b);
    await b.getByRole('button', { name: 'Paste your key' }).click();
    await b.getByLabel('Secret key').fill(nsec);
    await b.getByRole('button', { name: 'Sign in' }).click();
    await expect(b.getByText('Signed in · 2 visited, 1 want to visit')).toBeVisible();
    await expect(b.getByLabel('Passport nationality')).toHaveValue('gbr');
    await expect(b.getByText('Saved: Heathrow (LHR)').or(b.getByText(/Saved: .*\(LHR\)/))).toBeVisible();
    await b.goto('/countries');
    await expect(visitedToggle(b, 'Japan')).toHaveAttribute('aria-pressed', 'true');
    await expect(b.getByRole('button', { name: 'Want to visit Peru' })).toHaveAttribute('aria-pressed', 'true');

    // B's Kenya (merged, not lost) reaches A, and B removing Japan reaches A live.
    await b.getByRole('button', { name: 'Visited Japan' }).click();
    await expect(visitedToggle(page, 'Kenya')).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
    await expect(visitedToggle(page, 'Japan')).toHaveAttribute('aria-pressed', 'false', { timeout: 20_000 });

    // Sign out on B keeping the map; then sign out on A clearing the device.
    await b.goto('/settings');
    await b.getByRole('button', { name: 'Sign out' }).click();
    await b.getByRole('button', { name: 'Sign out, keep my map here' }).click();
    await expect(b.getByRole('button', { name: 'Create a sync key' })).toBeVisible();
    await b.goto('/countries');
    await expect(visitedToggle(b, 'Kenya')).toHaveAttribute('aria-pressed', 'true');
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Show secret key' }).click();
    await expect(page.getByLabel('Secret key').first()).toHaveText(nsec);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('button', { name: 'Sign out and clear this device' }).click();
    await page.goto('/countries');
    await expect(visitedToggle(page, 'Kenya')).toHaveAttribute('aria-pressed', 'false');
    await ctxB.close();
  });

  test('signing in survives a reload and keeps syncing; bad keys are explained', async ({ page }) => {
    const sk = generateSecretKey();
    await useTestRelay(page);
    await page.getByRole('button', { name: 'Paste your key' }).click();
    await page.getByLabel('Secret key').fill('npub1abc');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toContainText('That’s a public key (npub)');
    await page.getByLabel('Secret key').fill(Buffer.from(sk).toString('hex'));
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(syncLine(page)).toContainText('Synced');
    await page.reload();
    await expect(syncLine(page)).toContainText('Synced');
    await page.goto('/countries');
    await visitedToggle(page, 'Chile').click();
    await expect.poll(() => readDoc(sk)?.travel?.chl?.v ?? null, { timeout: 15_000 }).toBe(true);
  });

  test('a browser extension (NIP-07) signs in without the app seeing the key', async ({ page }) => {
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    await page.exposeFunction('__extSign', (t: EventTemplate) => finalizeEvent(t, sk));
    await page.exposeFunction('__extEnc', (to: string, pt: string) => nip44Encrypt(pt, getConversationKey(sk, to)));
    await page.exposeFunction('__extDec', (from: string, ct: string) => nip44Decrypt(ct, getConversationKey(sk, from)));
    await page.addInitScript((pubkey) => {
      const w = window as unknown as Record<string, (...a: unknown[]) => Promise<unknown>> & { nostr?: unknown };
      w.nostr = {
        getPublicKey: async () => pubkey,
        signEvent: (t: unknown) => w.__extSign(t),
        nip44: { encrypt: (to: unknown, pt: unknown) => w.__extEnc(to, pt), decrypt: (from: unknown, ct: unknown) => w.__extDec(from, ct) },
      };
    }, pk);
    await useTestRelay(page);
    await page.getByRole('button', { name: 'Use a browser extension' }).click();
    await expect(syncLine(page)).toContainText('Synced');
    await expect(page.locator('#sync')).toContainText('a browser extension');
    await expect(page.getByRole('button', { name: 'Show secret key' })).toHaveCount(0);
    await page.getByLabel('Passport nationality').selectOption('jpn');
    await expect.poll(() => readDoc(sk)?.prefs?.passport?.v ?? null, { timeout: 15_000 }).toBe('jpn');
  });

  test('a remote signer works by bunker link and by pairing a signer app', async ({ page, browser }) => {
    const sk = generateSecretKey();
    const bunker = startMockBunker(sk, relay.url);
    try {
      await useTestRelay(page);
      await page.getByRole('button', { name: /^Use a remote signer/ }).click();
      await page.getByLabel('Bunker link').fill(bunker.bunkerUrl);
      await page.getByRole('button', { name: 'Connect' }).click();
      await expect(syncLine(page)).toContainText('Synced', { timeout: 30_000 });
      await expect(page.locator('#sync')).toContainText('a remote signer');
      await page.goto('/countries');
      await visitedToggle(page, 'Norway').click();
      await expect.poll(() => readDoc(sk)?.travel?.nor?.v ?? null, { timeout: 20_000 }).toBe(true);
      expect(bunker.requests).toEqual(expect.arrayContaining(['connect', 'get_public_key', 'sign_event', 'nip44_encrypt']));

      // A second device pairs by nostrconnect:// (what Amber does after scanning the QR code).
      const ctx = await browser.newContext({ serviceWorkers: 'block' });
      const p2 = await ctx.newPage();
      await useTestRelay(p2);
      await p2.getByRole('button', { name: /^Use a remote signer/ }).click();
      await p2.getByRole('button', { name: 'Pair a signer app' }).click();
      await expect(p2.getByRole('img', { name: 'QR code to pair a signer app' })).toBeVisible();
      const uri = (await p2.getByRole('link', { name: 'Open signer app' }).getAttribute('href'))!;
      expect(uri).toMatch(/^nostrconnect:\/\//);
      await p2.waitForTimeout(500);
      await bunker.pair(uri);
      await expect(p2.getByText('Signed in · 1 visited, 0 want to visit')).toBeVisible({ timeout: 30_000 });
      await p2.goto('/countries');
      await expect(visitedToggle(p2, 'Norway')).toHaveAttribute('aria-pressed', 'true');
      await ctx.close();
    } finally {
      bunker.close();
    }
  });
});

