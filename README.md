# Country Tracker

An offline-first, mobile-optimised progressive web app for keeping track of the
countries you have visited and want to visit. It has a manually controlled 3D globe,
statistics and attraction lists for every country, and a live Google Flights
comparison when a flight provider key is configured.

- **React 19 + TypeScript + Vite 8**. The 3D globe is WebGL via **three.js / react-globe.gl**.
- **PWA**: `vite-plugin-pwa` + Workbox precaching. Travel records live in **IndexedDB**.
- **Design ("Midnight Atlas")**: Instrument Serif for headlines and Inter Variable
  for the interface. The globe, navigation and the Countries, Settings and About
  screens share one midnight background, so switching tabs never flashes. The
  country sheet and dialogs that slide up over them are warm ivory with dark text
  (or a dark slate sheet, set in Settings → Display → **Country pages**). The globe has a matte ocean, jade for visited and ochre for the wish
  list, and the selected country keeps its colour with a brass outline. Body text
  is 16 px, buttons have 12 px corners, focus rings are brass, and there are no
  glows.
- **Vercel**: static hosting, plus one serverless function, `/api/flights`, for live fares.

After the first online visit finishes downloading, everything except new fare
searches works offline. That covers the globe, tracking, statistics, attractions,
search, sorting, the airport directory, copying, CSV export and backup/restore.

---

## Contents

1. [Quick start](#quick-start)
2. [Deploying to Vercel](#deploying-to-vercel)
3. [Flight search configuration](#flight-search-configuration)
4. [Provinces and states: China and the United States](#provinces-and-states-china-and-the-united-states)
5. [How offline works](#how-offline-works)
6. [Your data, backup and restore](#your-data-backup-and-restore)
7. [Country list and counting convention](#country-list-and-counting-convention)
8. [Map and boundary conventions](#map-and-boundary-conventions)
9. [Statistics sources](#statistics-sources)
10. [Passport and entry requirements](#passport-and-entry-requirements)
11. [Sync across devices (Nostr)](#sync-across-devices-nostr)
12. [Attractions: sources and ranking method](#attractions-sources-and-ranking-method)
13. [Reference-data pipeline](#reference-data-pipeline)
14. [Testing](#testing)
15. [Project layout](#project-layout)
16. [Installing on phones](#installing-on-phones)

See [`docs/REPORT.md`](docs/REPORT.md) for missing data, external dependencies,
the test summary and device-testing limitations.

---

## Quick start

Requires Node 20.19+ (tested with Node 22).

```bash
npm install
```

```bash
npm run dev
```

The dev server runs without the service worker. To try offline behaviour, use the production build:

```bash
npm run build
```

```bash
npm run preview
```

`npm run build` type-checks, builds, and then runs `scripts/verify-build.mjs`.
That script fails the build if any reference dataset is missing from the
service-worker precache, if `/api/` is not excluded from the app-shell fallback,
or if an asset exceeds the precache size limit.

The bundled reference data is committed in `src/data/generated/`, so you do not
need to run the data pipeline to build the app.

## Deploying to Vercel

1. Import the repository in Vercel. `vercel.json` already sets the framework (Vite),
   the build command, the output directory (`dist`) and the function settings.
2. Optional: add the flight-provider environment variables (below) under
   **Project → Settings → Environment Variables**. The app deploys and works fully
   without them; the Flights tab then opens your search in Google Flights, already
   filled in.
3. Deploy.

What `vercel.json` configures:

| Path | Behaviour |
| --- | --- |
| `/`, `/index.html` | `Cache-Control: no-cache, must-revalidate` |
| `/sw.js` | `no-cache, no-store, must-revalidate` so updates are always detected |
| `/manifest.webmanifest` | revalidated; correct MIME type |
| `/assets/*`, `/workbox-*.js` | `public, max-age=31536000, immutable` (content-hashed) |
| `/api/*` | `no-store`; never rewritten to the SPA |
| everything else | rewritten to `/index.html` so direct routes such as `/countries` and `/settings` work on refresh |

> **Records belong to one origin.** Browser storage is tied to the exact site
> address (scheme + host). If you move the app to a new domain, or switch between
> a `*.vercel.app` preview and a custom domain, records do not follow. Download a
> backup on the old address and restore it on the new one.

## Flight search configuration

Live results come from **Google Flights via a third-party provider**, called only
from the server-side function `api/flights.ts`. Keys never reach the browser.

| Variable | Required | Purpose |
| --- | --- | --- |
| `FLIGHT_PROVIDER` | no | `searchapi` (default) or `serpapi` |
| `SEARCHAPI_API_KEY` | for SearchApi | [SearchApi](https://www.searchapi.io/docs/google-flights-api) key, sent as `Authorization: Bearer` |
| `SERPAPI_API_KEY` | for SerpApi | [SerpApi](https://serpapi.com/google-flights-api) key (query parameter, server-side only) |
| `FLIGHT_MAX_BATCH` | no | max destination cities per request (default 6, hard cap 8) |
| `FLIGHT_CONCURRENCY` | no | parallel provider calls (default 3, hard cap 4) |
| `FLIGHT_TIMEOUT_MS` | no | per-call timeout (default 25000) |
| `FLIGHT_CACHE_SECONDS` | no | short in-memory cache per instance (default 300; 0 disables) |
| `FLIGHT_GL`, `FLIGHT_HL` | no | Google localisation (default `us`, `en`) |

Copy `.env.example` to `.env.local` for `vercel dev`. Never prefix these variables
with `VITE_`: anything with that prefix is bundled into the public client.

**How it behaves**

- A search starts **only** when you press **Find cheapest flights**. Selecting a
  country, moving the globe, typing, or saving a home airport never calls the
  provider. (`GET /api/flights` only reports whether a key is configured.)
- One provider request is made per destination city. Airports in the same metro
  area, such as Paris CDG + ORY, are searched together. Requests run with bounded
  concurrency, and responses to a superseded search are ignored.
- Provider parameters (verified against each provider's documentation):
  - **SearchApi**: `show_cheapest_flights=true`, `sort_by=price`, `stops`,
    `travel_class`, `included_airlines=STAR_ALLIANCE|ONEWORLD|SKYTEAM`,
    `max_flight_duration`, `layover_duration_min/max`, `departure_token`,
    `booking_token`.
  - **SerpApi**: `sort_by=2`, `stops=0–3`, `travel_class=1–4`,
    `include_airlines=…`, `max_duration`, `layover_duration=min,max`, and the same
    tokens.
- The alliance selector changes the provider request. "Any airline" sends no
  filter, so non-alliance airlines are included. Alliance results can include
  codeshares, so each segment shows its operating carrier when the provider
  reports one. The app never claims that every segment is flown by alliance members.
- Errors are mapped to `CREDENTIALS_MISSING`, `CREDENTIALS_INVALID`, `QUOTA`,
  `TIMEOUT`, `PROVIDER_ERROR` and `NO_RESULTS`. Partial failures are shown as
  partial coverage. **Fares are never fabricated.**
- **Without a key:** the button reads *Search on Google Flights ↗* and opens a new
  tab on Google Flights with the search filled in: where from, where to (every
  airport for the country, e.g. Tokyo HND + NRT), departure and return dates, one way
  or round trip, adults and children, cabin, stops, airline alliance and currency.
  No request goes to `/api/flights`.
- **Fallback:** if the provider fails, the app shows the same filled-in *Open … in
  Google Flights* links (one for all cities and one per city), a copyable search
  summary, and any filters Google Flights can't take from a link (maximum journey
  time and layover length). When the provider returns its own Google Flights URL,
  that URL is preferred.
- **How the link is filled in:** Google Flights reads the search from its `tfs`
  parameter, a small protocol-buffer message encoded as base64url
  (`src/shared/flights.ts`, `googleFlightsTfs`). This format isn't documented by
  Google. It was checked against the live site in December 2026; if Google changes
  it, the link still opens Google Flights but may not fill in every field.
- **Round trips:** outbound options show a provisional "Round-trip total, from"
  price. *Choose return flight* calls the provider with the `departure_token`, and
  return options show round-trip totals (never added to the outbound price).
  Selecting a return fetches booking options with the `booking_token`.
- Durations come from the provider. When a duration is missing, it is calculated
  with the airports' IANA time zones (bundled directory), never by subtracting
  local clock times. Date-line crossings, next-day arrivals and DST changes are
  handled and covered by tests.
- **Saved results:** successful searches are kept on the device as snapshots
  (default 14 days, configurable, deletable). They are labelled
  *"Saved results · checked [date and time]"* and are never presented as current
  fares. Snapshots go into backups only when you opt in.

## Progress chip and country names

Under the search box, a compact chip shows your progress (ring · *X/197 visited* ·
★ want-to-visit count when you have any). Tap it for details: the percentage,
visited / want / not-yet counts and a breakdown by region. The zoom rail
(+, −, reset) is a slim 40 px column. On phones it steps aside while a country
sheet is open (the space above the sheet is too small; pinch still zooms) and moves
up under **Aa** while the first-run intro is showing.

The **Aa** button beside the progress chip shows or hides country names, and the
choice is remembered. Names use the app's font. When the globe stops moving,
only names that face the camera, fit on screen, stay clear of the interface and
don't overlap are shown. Larger countries come first and the selected country
always gets its name, so more names appear as you zoom in.

## Cities: capitals and biggest cities

The skyline button next to **Aa** opens *Cities on the globe*:

- **Off** (the default).
- **Capitals:** a gold star on every country's capital. Countries with more than
  one official seat show the others as a gold ring (The Hague, Cotonou, Putrajaya…).
- **Biggest cities:** a white dot on each country's biggest cities, up to five,
  plus the capital. At world view you see each country's biggest city and its
  capital; zoom in and the second, third and further cities appear. So it's easy
  to spot countries whose capital isn't the biggest city: Canberra and Sydney,
  Ankara and Istanbul, Washington and New York.

Labels go through the same overlap check as country names, and the selected
country's cities come first. The choice is remembered and syncs across devices.
Each country's **Overview** lists its biggest cities with approximate populations,
marks the capital, and adds the capital below when it isn't among them
(*"Canberra · capital · 9th biggest city"*, *"New Delhi · capital · part of Delhi"*).
The data is about 18 KB and works offline.

**How the cities are chosen** (`npm run data:cities`, `scripts/data/build-cities.ts`):

- Places, coordinates and capitals come from GeoNames (`cities500`, CC BY 4.0).
  Populations come from Wikidata (CC0, the latest dated figure, matched on GeoNames
  id) when it roughly agrees with GeoNames (within 2.5×), otherwise from GeoNames.
  Figures are for city limits; sources and years vary by country, so the app calls
  them approximate.
- Places within 25 km of a bigger one count as part of it (Brooklyn in New York),
  except capitals, which always count as their own city. A capital inside a city
  of 500,000+ (within 10 km, at least three times its size) is described as part
  of it, as New Delhi is of Delhi. Places below 15,000 people aren't ranked.
- Capitals follow the app's own capital wording. Countries with several seats or
  a disputed status are listed by hand in `data/manual/capital-cities.json`, with
  their roles (*seat of government*, *legislative capital*…). The same file lists
  the few GeoNames places left out because their figure covers a whole province,
  folds Bangkok's districts into Bangkok, and gives English names where GeoNames
  uses a local form or a transliteration (Cologne, Mecca, Herat).

## Provinces and states: China and the United States

China's page has a fourth tab, **Provinces**, and the United States' page a
**States** tab, to tick off where you've been.

### China: provinces and cities

- **33 provinces:** 22 provinces, 5 autonomous regions, 4 municipalities and
  Hong Kong and Macau. Taiwan stays its own destination, as in the country list.
- **372 cities:** all 333 prefecture-level divisions (cities, prefectures,
  autonomous prefectures and leagues), the 33 cities and counties governed
  directly by a province (Hainan's counties, Hubei's Xiantao, Xinjiang's corps
  cities…), and the four municipalities and two SARs, which count as one city each.
- Each province opens to its cities, the capital first. Names are in English and
  Chinese, and search finds either (*xian* finds Xi'an; 桂林 finds Guilin).
- Ticking a city ticks its province, and China if it isn't marked yet. Unticking a
  province unticks its cities. Each change is one step for **Undo**.
- Provinces and cities are saved, backed up, restored and synced like countries
  (records with ids such as `CN-SC` and `CN-SC-510100`). The country count and
  share links still count countries only.

### United States: states

- **50 states**, then **D.C. and territories**: Washington, D.C. and the five
  inhabited territories (Puerto Rico, Guam, the U.S. Virgin Islands, American Samoa
  and the Northern Mariana Islands), each with its capital. There are no city lists.
- Ticking a state or territory ticks the United States if it isn't marked yet.
  Progress counts the states (*12 of 50 states*) and the rest apart (*1 of 6*).
- Links can say `?country=usa&tab=states`. Ids are ISO 3166-2 (`US-CA`, `US-PR`).

### On the globe

- **Zoomed out**, you see the country's name, as before.
- **Zoomed in** (closer than about 1.9 globe radii for China, 1.8 for the US),
  the country's name gives way to its province or state names, with faint
  borders, even before you've ticked anything. Names are small, spaced-out capitals
  in muted ivory with no marker; visited ones are green. Bigger places get names
  first (Xinjiang, Tibet, Inner Mongolia, Qinghai, Sichuan; Alaska, Texas,
  California). A small one appears once it spans about 16 px on screen (Ningxia,
  Hainan, Beijing, Shanghai, Rhode Island as you zoom closer), and everything can
  appear at the closest zoom. The overlap check is the same as for country names,
  and city labels go first, so names never pile up. If a name's usual spot is taken or
  off screen, it moves elsewhere inside its province or state (`src/lib/placeLabels.ts`),
  on two lines if that fits better.
- **At the closest zoom** (below 0.7), China's provinces also show their Chinese
  name under the English one (SICHUAN, 四川).
- **No doubled names:** when the cities layer already shows Beijing's star, the
  Beijing province name is skipped. The same goes for Shanghai, Tianjin, Chongqing,
  Hong Kong, Macau, and Washington, D.C. with Washington.
- Once you've ticked a place, its country is drawn by province or state at every
  zoom: visited ones in jade, the rest in a muted jade (or the country's own
  colour if it isn't marked visited). Hong Kong, Macau and the US territories are
  drawn as territories, coloured once ticked. Tapping one says which tab lists it.

**Data** (`npm run data:provinces`, `scripts/data/build-provinces.ts`): China's
province list is `data/manual/china-provinces.json`, and cities come from Wikidata
(CC0) through each province's list of subdivisions. The build fails if any
province's count of prefecture-level divisions differs from the official count in
that file. The US list and capitals are `data/manual/us-states.json`. Label points
and land areas come from Natural Earth 1:50m (Admin 1, or Admin 0 for Hong Kong,
Macau and the US territories), and so do the shapes, simplified like the country
shapes and clipped to each country's outline. Both files are about 25 KB gzipped
and work offline.

## How offline works

- The Workbox service worker precaches the app shell, JS/CSS, icons, the manifest
  and every reference dataset. These are emitted as content-hashed JSON assets,
  and JSON is explicitly listed in `globPatterns`.
- The status shows **"Downloading offline data… (n/N)"** until the worker is
  active, controls the page, and every critical asset is in Cache Storage. Only
  then does it show **"Ready for offline use"**. On the globe this is a small dot
  in the top bar (pulsing brass with a progress ring while downloading, jade when
  ready, ochre with no connection); tap it for the full text. Settings spells it
  out. Errors (with **Retry**) and the update prompt always appear in full.
- An interrupted download shows an error with **Retry**. Your records are unaffected.
- `navigateFallback` serves `index.html` for direct routes offline.
  `navigateFallbackDenylist: [/^\/api\//]` plus a `NetworkOnly` rule make sure API
  requests never receive cached HTML or stale fares.
- **Updates:** a new version waits until you tap **Update now**. If an update fails
  to install, the previous version keeps working. Cache cleanup only touches
  Workbox caches; travel records, home airport and preferences live in IndexedDB
  and are never deleted by updates or cache cleanup (covered by an end-to-end test).

## Your data, backup and restore

- Records are stored **on this device, in this browser, for this site address**
  (IndexedDB database `country-tracker`, schema version 1). Nothing is uploaded
  unless you turn on [sync](#sync-across-devices-nostr), which encrypts first; the
  sync key and sync state are never included in backups. Settings explains this,
  shows storage usage, and offers **Request persistent storage**. Denial is handled
  gracefully, with a reminder to keep backups.
- **Paste a list of visited countries** (Countries screen and Settings): paste names
  one per line or separated by commas. Other names (USA, Burma, Holy See…),
  capitalised ISO codes (FR, DEU), flag emoji, numbered or bulleted lists, and notes
  such as "(2019)" are understood. You review the matches before anything changes:
  - Typos ("Phillipines") come back as *Did you mean…?*.
  - Ambiguous names ("Congo", "Korea") ask you to choose.
  - Territories (Hong Kong, Greenland) are explained, with an option to mark the
    associated country instead.
  - Unrecognised entries are listed.
  One tap marks the selection, and **Undo** reverts the whole batch.
- **Copy visited countries:** alphabetical, one per line or comma-separated. If
  clipboard access fails, the text appears in a selectable box.
- **CSV export:** UTF-8 (with BOM for spreadsheet apps), RFC 4180 escaping, columns
  `country_id,country_name,visited,want_to_visit`, and dated file names such as
  `country-tracker-visited-2026-12-02.csv`. Scopes are visited, want to visit, and
  all 197. Mobile devices use the share sheet where supported.
- **Backup (JSON):** travel flags, home airport, flight preferences, interface
  preferences, destination-airport selections, saved forms, schema version, and
  optionally saved flight results.
- **Restore:** the file is validated (app id, schema version, known destination
  IDs), then you see a preview of new, changed and identical records. You choose
  **Merge** (the newer change wins per country) or **Replace** (asks for confirmation).

All of the above works offline.

## Sharing your map

**Settings → Share your map** creates a public link to your visited countries, and
can also make a picture of your map. The design keeps you private:

- **The link is the data.** Your visited countries are packed into a short code:
  a bitset over a frozen, versioned list of the 197 destinations, in base64url
  (`/shared#v1.…`). Nothing is uploaded and there is no database.
- **Same countries, same link.** The code is canonical: it has no name, account,
  device ID, timestamp or random part. Two people with exactly the same countries
  get exactly the same URL, so a link doesn't single anyone out.
- **The server never sees the countries.** They sit in the URL fragment (after
  `#`), which browsers don't send in requests. Vercel logs only `/shared`.
- **Visited countries only by default.** There is an opt-in to include the
  want-to-visit list (`v1.<visited>.<want>`).
- **The shared view** (`/shared#…`) shows a read-only 3D globe, the count and the
  country list. It compares with the viewer's own map on their device, and can copy
  the countries into the viewer's map (with Undo).
- **Limits, stated in the app:** anyone with the link can see the list, and a link
  can't be withdrawn. Changing your countries produces a new link; old links keep
  showing the old list. A very unusual combination of countries could still be
  recognisable to people who know you.

- **Share as image:** a 1080×1350 PNG drawn on the device (2D canvas, bundled
  fonts and geometry, Equal Earth projection). It shows your count and progress,
  a world map with visited (and optionally wish-list) countries highlighted, a
  breakdown by continent, and the app name. It shows only countries, like the link.
  It can be shared through the system share sheet where supported, or downloaded.

The v1 ID order is frozen in `src/lib/share-code.ts` and locked by tests. A change
to the core list must add a `v2` format, so existing links keep working.

## Country list and counting convention

The default list has **197 destinations**:

- the **193 UN member states**,
- **Palestine** and the **Holy See** (UN observer states; the Holy See is
  represented as the travel destination **Vatican City**),
- **Taiwan** and **Kosovo**.

Dependent territories (Greenland, Hong Kong, Puerto Rico…), Western Sahara and
Antarctica are drawn on the globe, but they are not counted and cannot be marked.
Tapping one explains its status and links to the associated state.

The registry (`data/manual/destinations-base.tsv` → `data/registry/destinations.json`)
uses stable internal IDs: the lowercase ISO alpha-3 code, or `xkx` for Kosovo,
whose XK/XKX codes are user-assigned rather than official ISO. Every source has an
**explicit, validated mapping**: Natural Earth, UN WPP, World Bank, IMF, Freedom
House slugs, Pew, OurAirports and Wikidata. Datasets are never joined by display
name at runtime. Optional destinations can be added in
`data/manual/destinations-extra.tsv` with `core=false`, so the core count cannot
change silently.

## Map and boundary conventions

Geometry: **Natural Earth 1:50m Admin 0 – Countries, v5.1.2** (public domain).
Natural Earth's default view is *de facto*. The pipeline applies documented
modifications (`data/manual/geometry-modifications.json`) for a convention
*informed by* UN cartography:

- Crimea is shown as part of Ukraine (UNGA res. 68/262).
- The Golan Heights are shown as part of Syria (UNSC res. 497).
- Western Sahara is one non-self-governing territory (not a destination).
- Northern Cyprus is merged into Cyprus, and Somaliland into Somalia.
- Taiwan and Kosovo are separately selectable destinations.
- Disputed and breakaway areas (Kashmir, Aksai Chin, Arunachal Pradesh, Abyei,
  Kuril Islands, Abkhazia, South Ossetia, Transnistria, Crimea, Golan…) are drawn
  as **dashed outlines** in a dedicated colour, with tooltips. Artsakh is excluded
  because it dissolved in January 2024, after Natural Earth 5.1.2 was published.

Geometry is simplified to about 20k vertices (TopoJSON, about 66 KB gzipped).
Thirty microstates and small island states get enlarged, zoom-scaled markers.
Overlapping markers open a chooser. Camera focus points and zoom extents are
computed per country, with documented overrides for dispersed or
antimeridian-crossing states (`data/manual/focus-overrides.json`).

**This is a modified third-party map. It is not endorsed by the United Nations.**

## Statistics sources

| Statistic | Source | Notes |
| --- | --- | --- |
| Population | UN World Population Prospects 2024, 2025 medium-variant projection | One release, one year. Ranks are computed from the bundled values across all 197 (not affected by list filters). |
| GDP per capita (nominal) | World Bank `NY.GDP.PCAP.CD` (latest reported year) | IMF WEO `NGDPDPC` fallback only where the World Bank has no value (Taiwan), labelled as a possible estimate. Current US$. |
| GDP per capita, PPP | World Bank `NY.GDP.PCAP.PP.CD` (latest reported year) | Shown separately from nominal, in current international dollars (Int$). IMF WEO `PPPPC` fallback on the same rule. |
| Freedom House | *Freedom in the World 2025* ("2025 edition · assesses 2024") | Parsed only from each 2025 report's own `scorecard fiw 2025` block, never from the current-edition sidebar widget on the same page. Negative component scores are preserved. Palestine shows West Bank and Gaza Strip separately. Vatican City: "Not assessed". |
| Religion | Pew Research Center, 2020 estimates | "Majority religion" only above 50%; otherwise "Largest religious groups · no religious majority". The 12 destinations under 100,000 people that Pew does not cover show "Not available" (see report). |

## First run and the country sheet

- **First run:** until you mark a country, the bottom of the globe asks *"Where have
  you been?"* with **Find a country** (focuses search) and **Paste your list**
  (opens the paste panel on Countries), plus *"Your map stays on this device."*
  It retires for good after your first country (un-marking it later doesn't bring
  it back) or when you close it. The progress chip and legend appear once it's gone.
- **Country sheet:** a compact header (flag, name, region, then *"123.1 million
  people · Visited"*), one clear main button (**Mark as visited**, which becomes a
  quieter **Visited**) and a secondary **Want to visit** / **Want to return**.
  Marking shows *"Japan added · 10 of 197"* with **Undo**.
- **Full-screen page:** on phones, tapping or searching for a country opens its page
  full screen, from the top of the screen to the navigation bar. The whole page
  scrolls as one with ordinary scrolling (no swipe gestures to learn). A slim bar
  with the close button stays at the top and shows the country's name once the
  big title has scrolled away, and the tabs stay pinned beneath it. Switching tabs
  while they're pinned starts the new tab at its top. The globe behind stops
  drawing while it's covered, so scrolling stays smooth, and the page itself never
  bounces. **Show on globe** shrinks the page to a small bar (name, status,
  **Details**, close) so the globe is visible; **Details** reopens it. On desktop
  it's a side panel with the same layout.
- **Colour:** Settings → Display → **Country pages** offers **Light** (ivory, the
  default), **Dark** (slate) and **Auto**, which follows the device's dark mode as
  it changes. The visa, Freedom House and UNESCO badges have dark-mode colours.
- **Three tabs:** **Overview** (capital and UN status as rows, then population, GDP,
  PPP, Freedom House and religion, each with its source), **Explore** (a **Sights** /
  **Heritage** switch) and **Flights**. The view is in the URL (`tab=overview`,
  `sights`, `heritage`, `flights`); older `tab=attractions` and `tab=history` links
  open Sights and Heritage.

## Passport and entry requirements

- **Setting:** Settings → **Passport** has a *Passport nationality* picker with 199
  passports (the 197 countries plus Hong Kong and Macao). It's optional, saved on
  this device and included in backups. It leaves the device only if you turn on
  sync, and then only encrypted.
- **Country sheet:** with a passport chosen, the sheet header shows a colour-coded
  badge on every tab, such as *"Visa-free · 90 days · United States passport"*.
  The badges are **Visa-free** (with the day limit where known), **Visa on arrival**,
  **eTA** (online travel authorisation before you fly), **eVisa**, **Visa required**,
  **No admission** and **Your passport country**. Overview adds a sentence on what
  that means, the dataset date and a **Change passport** link. Without a passport,
  Overview offers the same picker inline.
- **Data:** the [Passport Index dataset](https://github.com/imorte/passport-index-data)
  (MIT, compiled from passportindex.org; updated 17 Feb 2026). It's matched on ISO
  alpha-3 codes and covers all 197 × 199 pairs with no gaps. It's bundled as a
  17 KB (gzipped) precached asset, so it works offline. It describes tourist
  visits; the app tells people to confirm with official sources because rules change.

## Sync across devices (Nostr)

Optional and off by default. Settings → **Sync across devices** keeps these the
same on every device you sign in on:

- visited and want-to-visit countries;
- passport and home airport;
- flight preferences: cabin, currency, travellers, alliance, stops and trip type;
- display settings: country names, motion, disputed areas and the country page colour.

Flight searches, saved fares, per-country arrival airports and storage settings
stay on each device.

**Signing in.** There's no email, password or account server: your account is a
Nostr key. There are four ways in:

- **Create a sync key.** Makes a fresh key and shows the `nsec` once, with
  **Copy** and an *"I've saved my secret key"* confirmation. Recommended, because
  your public Nostr profile isn't linked to the app.
- **Paste your key.** Accepts `nsec1…`, 64-character hex, or `ncryptsec1…`
  (NIP-49, with its password). A pasted `npub` is explained.
- **Use a browser extension (NIP-07).** For example Alby or nos2x. The app never
  sees the key, and the extension must support NIP-44.
- **Use a remote signer (NIP-46).** Paste a `bunker://` link, or **Pair a signer
  app** such as Amber: scan the QR code, or tap **Open signer app** on the same
  phone.

The key (or the remote signer's pairing) is remembered on that device until you
**Sign out**. Signing out offers *keep my map here* or *clear this device*, and
the account's encrypted copy stays on the relays. **Show secret key** reveals the
`nsec` on devices that hold it.

**What is stored where.** Each account has one addressable event of kind 30078
(NIP-78, generic app data):

- Its `d` tag is `sha256("country-tracker/sync/v1/" + pubkey)`, so relays see a
  meaningless hash rather than an app name.
- Its content is the whole sync document, encrypted with **NIP-44 to your own key**.

Relays can see your public key, your IP address, when you sync and the size of
the ciphertext. They can't see your countries, passport, airport or settings.
Someone who knows this scheme and a given npub could check whether that npub uses
the app, which is another reason to use a dedicated key.

**Merging.** The device copy stays the primary one, and everything works offline
as before.

- **Merge rules.** Countries merge one by one, and each synced setting is a
  single field. The newer change wins, and on a tie the account's copy wins.
- **Removals.** Removing a country records a removal, so it reaches other devices
  instead of being undone by them.
- **First sign-in.** Signing in on a device that already has countries merges
  them in. On that first sign-in, the account's existing settings win over the
  device's defaults.
- **When it syncs.** At start, about 1.5 s after a change, when the device comes
  back online, when the app returns to the foreground, every 5 minutes, and live
  when another device publishes.
- **Offline.** Changes made offline sync later, because the engine compares the
  device against the last synced copy.

**Relays.** The defaults are `wss://relay.damus.io`, `wss://nos.lol` and
`wss://relay.primal.net`. Edit them under **Relays**: `wss://` only, plus `ws://`
to `localhost` for your own relay. Use the same list on every device.

The Nostr code (`nostr-tools`, about 41 KB gzipped, plus the panel at 7.6 KB)
loads only when Settings is opened or the device is signed in.

## Attractions: sources and ranking method

Every destination has two lists, bundled offline, shown under **Explore**:
**Sights** (top tourist attractions) and **Heritage** (top historical & religious
sites). The second has All / Historical / Religious
filters, and a site can be both. Each list shows up to 10 entries (five at first,
then **Show all**), with one canonical record per place.

- **Candidates:** Wikidata (CC0) places located in the destination, with
  coordinates and a tourism, nature, heritage or religious type, plus every item
  with a UNESCO World Heritage ID. Hotels, restaurants, businesses, schools,
  hospitals, airports and stations are excluded. Inhabited places, rivers and
  regions are excluded unless they are museums, national parks, archaeological or
  religious sites. Demolished items and museum collection objects are excluded, as
  are a few documented non-visitable items (`data/manual/attraction-exclusions.json`).
- **Ranking signal:** English Wikipedia page views over the 60 days before the
  check date (Wikimedia PageViewInfo, CC0). Ranks are computed per destination
  across all its candidates, so a city-level rank never becomes a national claim.
  The label is **"App-calculated popularity (online interest)"**. Page views are
  reader interest, used as a documented proxy for popularity.
- **Traveller ratings and review counts are not shown.** No openly licensed
  traveller-rating source permits offline redistribution, and the app never
  invents them.
- **UNESCO badge:** shown only when the place has a World Heritage ID (Wikidata
  P757). It links to the UNESCO list entry and does **not** affect order.
- **Descriptions** are generated from Wikidata facts plus category text. They are
  not copied from guidebooks.
- Places under 300 views in the window are omitted, so countries with little
  evidence show fewer entries or an explicit data gap.

Refresh with `npm run data:attractions`. The pipeline resumes from caches in
`data/raw/attractions/`; use `REFRESH=1` to re-query. It never touches user records.

## Reference-data pipeline

All scripts are in `scripts/data/` (TypeScript, run with `tsx`). Raw downloads are
cached in `data/raw/`, which is git-ignored.

| Command | Output |
| --- | --- |
| `npm run data:registry` | `data/registry/destinations.json` (validated explicit mappings) |
| `npm run data:geometry` | `src/data/generated/geometry.topo.json`, `geo-meta.json` |
| `npm run data:stats` | `src/data/generated/stats.json` |
| `npm run data:airports` | `src/data/generated/airports.json` (OurAirports, scheduled passenger airports with IATA codes, IANA time zones, metro areas, curated major airports, documented gateways) |
| `npm run data:attractions` | `src/data/generated/attractions.json` |
| `npm run data:visas` | `src/data/generated/visas.json` (Passport Index: entry requirement per passport and destination, as compact tokens decoded by `src/shared/visa.ts`) |
| `npm run data:cities` | `src/data/generated/cities.json` (GeoNames and Wikidata: each destination's capitals and biggest cities, decoded by `src/shared/cities.ts`) |
| `npm run data:provinces` | `src/data/generated/provinces.json`, `provinces.topo.json` (Wikidata and Natural Earth: China's provinces and cities, the US states, label points, areas and shapes, decoded by `src/shared/places.ts`) |
| `npm run data:bundle` | `destinations.json`, `sources.json` (source manifest, licences, computed data-gap report) |
| `npm run data:all` | all of the above, in order |

Every step validates its joins and fails loudly. Examples: a curated airport that
closed (Phnom Penh PNH → KTI), an airport whose IATA code changed (Chișinău KIV →
RMO), or a destination with neither an airport nor a documented gateway. Wikidata
queries go to the QLever mirror by default; set `WIKIDATA_SPARQL_URL` to use
`query.wikidata.org`.

## Testing

```bash
npm test
```

That runs **203 unit tests** (Vitest): coverage, data joins, ranking, persistence,
restore (including the passport and provinces), pasted-list parsing, visa tokens and the bundled visa table, the bundled cities (a capital for every destination, ranks, well-known cases, English names) and their helpers, China's provinces and cities (official counts per province, capitals, ids, shapes) and the tick rules, the US states (50 states, D.C. and territories, capitals, progress), label points, areas and single-city places, where names go inside their shapes, one-step undo of a city with its province, sync merging (including the country page colour and the cities setting), tombstones, key parsing, relay rules and NIP-44 round trips, share codes, population wording, legacy tab links, airport mapping, search, provider requests, itinerary normalisation, time
zones, deployment config and the API entry point.

```bash
npm run build
```

```bash
npm run test:e2e
```

That runs **61 end-to-end tests** (Playwright, headless Chromium with SwiftShader
WebGL), covering the stationary globe, drag, zoom, tap, search transitions,
reduced motion, the WebGL fallback, microstates, offline reopen, export/backup,
the home-airport flow, flights results, the fallback, saved fares, pasting a list,
PPP display, share links, the country-names toggle, the cities layer (capitals,
biggest cities, the Overview list, the menu on desktop), China's Provinces tab (ticking
a city ticks its province and China, reload, undo, search, the globe shading, no tab
elsewhere, offline), the US States tab, province and state names on the globe (zooming
in replaces the country's name, borders before any tick, small ones and Chinese names
closer, no overlaps, no doubled names with the cities layer, visited names in green),
the progress chip details, the
offline status dot, the open-source notice, the share image, the first-run intro,
the three-tab country sheet, the full-screen country page (a real finger swipe
scrolls it, the bar and tabs stay pinned, the globe and page stay still, Show on
globe and back), old tab links, the ivory sheet, the dark and Auto
country page colours, the midnight tab screens, the passport setting with visa badges (including offline), and Nostr sync
between two devices with a local test relay (new key, pasted key, browser
extension, bunker link and signer-app pairing). If your
Playwright browser differs from the pinned `@playwright/test` version, set
`PW_CHROMIUM_PATH`.

## Project layout

```
api/flights.ts            Vercel function (GET status, POST search)
server/flights/           provider adapters (SearchApi, SerpApi) and handler
src/shared/               request contract, validation, normalisation, time zones (client + server)
src/components/           globe, 2D fallback, panel, tabs, flights UI
src/screens/              Countries, Settings, About
src/state/, src/lib/      store (IndexedDB), search, CSV, backup, share helpers
src/pwa/                  offline status, update and install prompts
src/sync/                 Nostr sync: document merge, signers, engine, Settings panel
src/data/generated/       bundled reference datasets (committed)
data/manual/              hand-maintained inputs (registry, aliases, mappings, gateways…)
scripts/data/             reproducible pipeline
tests/unit, tests/e2e     Vitest and Playwright suites
tests/support/            local Nostr relay and NIP-46 signer used by the e2e tests
```

## Installing on phones

- **Android (Chrome):** Settings → *Install the app*, or the browser's ⋮ menu →
  *Install app*. A native install prompt appears where the browser supports it.
- **iPhone/iPad (Safari):** Share → *Add to Home Screen* → *Add*.

The manifest uses standalone display, a stable start URL (`/?source=pwa`), theme
colours, 192/512 px icons, a maskable icon and an Apple touch icon.

## Versioning

Each update released to `main` raises the version by 0.1: 1.1, 1.2, 1.3 and so on.
It lives in `package.json` (`1.8.0`, set with
`npm version 1.9.0 --no-git-tag-version` for the next one). Settings shows it as
*"App 1.8 · built …"*.

- **1.8:** more province and state names fit: a name moves within its shape, or takes
  two lines, when its usual spot is taken or off screen. Unbroken borders, and no
  pop-up left behind after a tap on touch screens.
- **1.7:** province and state names on the globe when zoomed in, with faint
  borders; the United States gets a States tab (50 states, D.C. and territories).
- **1.6:** China's provinces and cities to tick off (a Provinces tab), shown on
  the globe by province.
- **1.5:** cities on the globe (Off, Capitals, Biggest cities) and a biggest-cities
  list in each country's Overview.

- **1.4:** Google Flights opens with where from, where to, departure and return
  dates (and travellers, cabin, stops, alliance, currency) filled in. Without a
  flight-provider key, the Flights button goes straight there.
- **1.3:** a chosen country opens as a full-screen page that scrolls as one, with
  a pinned close bar and tabs; replaces 1.2's swipeable half-height sheet.

- **1.2:** Settings → Display → Country pages (Light, Dark, Auto); a swipeable
  half-height sheet (replaced in 1.3).
- **1.1:** sync across devices with a Nostr key.

## Licences and attribution

App code: MIT (see `LICENSE`). The bottom of Settings says the app is free and
open source and links to this repository (view the code, or fork and remix it).
Fonts (self-hosted, SIL Open Font License 1.1):
Inter and Instrument Serif. Only the Latin subsets are bundled, about 190 KB,
and they are precached for offline use. Icons are inline SVGs drawn for this app.
Libraries for sync: `nostr-tools` (Unlicense) and `uqr` (MIT, QR codes). Data: Natural Earth (public domain), UN WPP 2024
(CC BY 3.0 IGO), World Bank (CC BY 4.0), IMF (attribution), Pew Research Center
(attribution), Wikidata and Wikimedia page views (CC0, including China's cities), GeoNames (CC BY 4.0), OurAirports (public domain),
the Passport Index dataset (MIT), and Freedom House (see the redistribution note in `docs/REPORT.md`).
