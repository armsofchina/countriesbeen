# Delivery report: missing data, external dependencies and testing

Snapshot dates: reference data retrieved **2026-12-02**. The attraction popularity
window is the 60 days before that date. The Freedom House edition is fixed at
**2025**.

## 1. External configuration you need to provide

| Item | Status | What to do |
| --- | --- | --- |
| Flight provider key | **Not configured** (none supplied) | Add `SEARCHAPI_API_KEY` (or `FLIGHT_PROVIDER=serpapi` + `SERPAPI_API_KEY`) in Vercel. Until then the Flights tab opens the search in Google Flights with airports, dates and travellers filled in. No fares are shown in the app. |
| Live provider verification | **Not run against a real key** | Request mapping, error handling and normalisation are tested against the providers' documented parameters and response shapes (fixtures in `tests/fixtures/`). Run one search after adding a key to confirm the account works. |
| Freedom House redistribution permission | **Needs your decision** | Freedom House data is "free for personal, academic, governmental, nonprofit, and other limited uses". Commercial use or redistribution needs written permission ([data-request](https://freedomhouse.org/data-request)). The 2025 scores are bundled with attribution and links. For a public or commercial deployment, request permission, or remove the Freedom House block by emptying `freedomHouse` in `data/manual/mappings.json` and rerunning `npm run data:stats`. |
| Provider terms for saved results | Your account's terms apply | Snapshots are user-controlled. They are kept 14 days by default (3–30 configurable), can be deleted from Settings, and are excluded from backups unless opted in. Check your SearchApi/SerpApi plan's retention terms; SearchApi's `zero_retention` is enterprise-only. |
| Sync relays | Defaults set, editable | Sync uses `wss://relay.damus.io`, `wss://nos.lol` and `wss://relay.primal.net`. From this build environment nos.lol and relay.primal.net answered; relay.damus.io refused the cloud machine's connection (it is widely reachable from phones and home networks). One reachable relay is enough. Public relays may prune data, so consider a paid or self-hosted relay for long-term durability. |
| Custom domain | Optional | Records are per origin. Choose the production domain before users start recording, or ask them to back up and restore. |

## 2. Source gaps (shown honestly in the app)

These are **source gaps** (the source publishes no value). They are not import
errors: the pipeline validates every mapping and fails on import errors. The
app's About screen lists them live, computed from `src/data/generated/sources.json`.

| Field | Destinations | Reason |
| --- | --- | --- |
| Religious composition | Andorra, Antigua and Barbuda, Dominica, Liechtenstein, Marshall Islands, Monaco, Nauru, Palau, Saint Kitts and Nevis, San Marino, Tuvalu, Vatican City (12) | Pew's 2020 estimates cover only places with ≥100,000 people. No verified official-census fallback is bundled yet. **To fill:** add entries with source URL and observation year to `data/manual/religion-fallbacks.json` (mechanism implemented and displayed), then rerun `npm run data:stats`. Census figures were not added from memory, to avoid unverified numbers. |
| GDP per capita | North Korea, Vatican City | Neither the World Bank nor the IMF WEO publishes a value. |
| GDP per capita, PPP | Cuba, Monaco, North Korea, Vatican City | No PPP estimate from the World Bank or the IMF WEO. Some PPP values are old (for example Venezuela 2011, Yemen 2013, Eritrea 2011, South Sudan 2015); the year is shown with the value. Taiwan and Liechtenstein use the IMF `PPPPC` fallback, labelled as a possible estimate. |
| GDP per capita (older years) | Eritrea 2011, South Sudan 2015, Yemen 2018, Cuba 2020, Syria 2022 | The World Bank's latest reported year is shown with the value. The IMF is used only when the World Bank has nothing (Taiwan). |
| Freedom House 2025 | Vatican City | Not assessed by Freedom House. |
| Attractions (fewer than 5 qualifying) | Andorra 4, Cabo Verde 2, Comoros 1, Dominica 3, Equatorial Guinea 3, Eswatini 3, Fiji 4, Gabon 4, Grenada 4, Guinea 4, Guinea-Bissau 1, Kiribati 1, Liberia 4, Marshall Islands 1, Micronesia 2, Nauru 4, Palau 3, Saint Kitts and Nevis 3, Saint Vincent 3, São Tomé and Príncipe 2, Sierra Leone 2, Solomon Islands 4, Togo 1 | Too little openly licensed evidence above the 300-view threshold. Fewer entries are shown, with a note. |
| Attractions (none) | Tuvalu | An explicit data-gap message is shown. |
| Traveller ratings / review counts | All | No openly licensed source permits offline redistribution. Ranks are labelled "App-calculated popularity (online interest)". To add ratings, a licensed source (e.g. a Tripadvisor Content API agreement) would be needed. |
| UNESCO list | n/a | whc.unesco.org refused automated requests from the build environment (HTTP 403). Badges therefore rely on the World Heritage ID recorded in Wikidata (P757), linked to the UNESCO list entry. |

### Points to review editorially

- **Attraction rankings** use 60 days of page views, so they reflect recent online
  interest. That includes news spikes (for example, the Rock and Roll Hall of Fame
  around its ceremony) and seasonal effects. A few non-visitable items were
  excluded by hand, with reasons, in `data/manual/attraction-exclusions.json`.
  Order is never edited by hand.
- **Wikidata's country property** places some sites in more than one destination
  (Niagara Falls, Mount Everest, the East Jerusalem holy sites listed under
  Palestine and Israel). This reflects the source's multi-country tagging.
- **Natural Earth 5.1.2** predates some changes. Artsakh's dissolution (2024) is
  handled by excluding it. The Donetsk and Luhansk outlines keep Natural Earth's
  labels.
- **Curated major airports and gateways** (`data/manual/major-airports.json`,
  `gateways.json`) are editorial. Ukraine and Palestine have no scheduled civil
  airports, so they list documented neighbouring gateways with overland notes.

## 3. Unresolved / deferred items

- **iPhone Safari and real Android hardware** were not available. See section 5.
- **Dependency audit:** `npm audit` reports advisories only in build-time tooling
  (`workbox-build`'s glob/minimatch, `mapshaper`'s dependencies). There are none in
  runtime dependencies shipped to browsers or in the serverless function.
  `@vercel/node` was removed; the function uses the Web-standard `Request`/`Response`
  signature.
- **Bundle size:** the 3D globe chunk is about 500 KB gzipped (three.js + globe.gl),
  loaded lazily and precached once. `h3-js` (unused hex layers) is stubbed out at
  build time.
- **Visa data freshness:** entry rules come from the Passport Index dataset
  (updated 17 Feb 2026), which is community-maintained and covers tourist visits
  only. Run `npm run data:visas` with `REFRESH=1` to pick up a newer release. The app
  shows the dataset date and asks people to confirm with official sources.
- **City populations:** figures are for city limits, which countries draw very
  differently (Chongqing and Chengdu count whole municipalities; Thai cities count
  only the municipality). Wikidata updates GeoNames only when the two roughly
  agree, so some figures are several years old (Doha's GeoNames figure puts it
  behind Ar Rayyan). Rankings within most countries are right; the app calls the
  figures approximate. Places whose GeoNames figure covers a whole province are
  listed in `data/manual/capital-cities.json` and left out.
- **China's cities:** the list is China's prefecture-level divisions as Wikidata
  records them (checked against the official count per province, 333 in all, at
  build time), plus the 33 places governed directly by a province. Caohu, a
  Xinjiang corps city created in 2025, has no division code in Wikidata yet, so
  its id uses its Wikidata id. A future reform (a merger like Laiwu into Jinan in
  2019) makes the build fail until the manual counts are updated; a city removed
  that way keeps its saved record, which no longer shows in the list.
- **Provinces and states are not in share links** or the CSV export; they are in
  backups and sync.
- **Province and state names on the globe** use Natural Earth's label point for each
  place and its land area at 1:50m (a little under official figures where the
  coastline is generalised; it only orders the names). The zoom at which names
  replace the country's, and the 16 px size a small place needs before it gets a
  name, were tuned by eye on a Pixel 7 and a 1366×860 desktop.
- **US states** come with their capitals from a hand-maintained list
  (`data/manual/us-states.json`); there are no city lists for the United States.
- **Google Flights link:** the search is encoded in Google's undocumented `tfs`
  parameter (route, dates, trip type, travellers, cabin, stops, alliance), checked
  against the live site in December 2026. Google could change the format; the link
  would still open Google Flights, perhaps without every field filled in. Maximum
  journey time and layover length can't be passed and are listed to set there.

## 4. Tests completed

**Unit (Vitest): 203 passing.** `npm test`

- Coverage and joins: exactly 197 core destinations; microstates, Taiwan and
  Kosovo selectable; every destination mapped to geometry, focus, statistics and
  airports or a gateway; unique per-source mappings; boundary modifications applied.
- Statistics: population rank 1..197 from bundled values; World Bank vs IMF
  fallback; Palestine has separate West Bank and Gaza Strip records; Vatican "Not
  assessed"; negative scores preserved; the Freedom House parser ignores the
  current-edition sidebar widget and rejects non-2025 pages; the "Majority
  religion" threshold.
- Pasted lists: line and comma lists; bullets, numbering, checkmarks, years and
  notes stripped; aliases, accents, capitalised ISO codes and flag emoji;
  lowercase words not mistaken for codes; "Korea, South"-style names; England,
  Scotland and Wales counted once as the UK; typo and partial-name suggestions;
  ambiguous "Congo"/"Korea"; territories; unrecognised entries; batch mark and
  one-step undo with persistence.
- Share codes: the frozen v1 order matches the 197 core destinations; round
  trip; canonical (order and duplicates don't matter); no IDs or names in the code;
  empty and complete maps; optional wish list; malformed, non-canonical and
  future-version codes rejected; the country set lives only in the URL fragment.
- GDP PPP: a separate indicator in international dollars (US PPP equals US
  nominal); World Bank first, IMF fallback; unavailable values left empty.
- Search and list: aliases (USA, UK, Turkey/Türkiye, Czech Republic, Burma, …),
  accent/case-insensitivity, ISO codes; population sort with missing values last;
  filters.
- Persistence (fake IndexedDB): flags persist across reopen, undo, home airport
  persistence and clearing, merge vs replace imports.
- Backup and CSV: round trip, schema and unknown-ID validation, restore preview,
  RFC 4180 escaping, dated file names, copy formats; the passport round-trips, an
  invalid one is dropped with a warning, and older backups without it restore cleanly.
- Sync (Nostr): first sync publishes the device; a second device keeps its own
  countries but takes the account's settings; removals leave tombstones that beat
  older copies and can be re-added later; concurrent edits merge per country and
  per setting (order-independent, ties to the account copy); unchanged state
  matches the last synced copy exactly; display settings exclude device-only
  fields; the country page colour syncs as its own field (so 1.1 clients ignore it
  rather than re-publishing), and an account value wins over a device whose last
  sync predates it; unknown colour values fall back to light; malformed or foreign documents are rejected; `nsec`/hex/`ncryptsec`
  parsing (wrong password explained, `npub` explained); relay URL rules; the `d`
  tag is a hash; NIP-44 self-encryption round trips and signed events verify.
- Visas: every Passport Index value encodes and decodes; badge and explanation
  wording; the dataset date is read from the README; the bundled table covers all
  197 destinations for every passport (plus Hong Kong and Macao) with no blanks;
  spot checks (US → UK eTA, US → Canada 180 days visa-free, US → China visa
  required, Afghanistan → Albania eVisa, Hong Kong → China visa-free, own country).
- Airports: unique IATA codes, valid IANA zones, closed airports excluded,
  Kosovo/Taiwan mapping, gateways with country flags, metro grouping and dedup.
- Flights: validation; SearchApi/SerpApi parameter mapping; **the alliance changes
  the provider request**; header auth; missing credentials (no provider call);
  quota; timeout; partial coverage with bounded concurrency; "no results" stays
  empty (no fabricated fares); cache keyed on all parameters; normalisation of
  nonstop and multi-stop itineraries, layovers, totals, overnight, airport change,
  self-transfer, separate tickets, operating carrier, provisional round-trip
  price; tz-aware duration calculation including DST and date-line crossings;
  the Google Flights `tfs` encoding (byte-exact against links checked on the live
  site: several airports, one way, round trip with stops and alliance) and
  filters-to-finish.
- Cities: every destination has a capital (Nauru: government offices), rows are
  biggest first with ranks 1–5, Canberra/New Delhi/The Hague/Ramallah are described
  correctly, Amsterdam, Karachi and Riyadh rank first, Bangkok's districts are
  folded in, names are English; population formatting, ordinals, distance,
  place merging and globe ordering. Sync of the cities setting.
- China's provinces: 33 tracked divisions without Taiwan, the official count of
  prefecture-level divisions in every province (333), the places governed directly
  by Hainan, Hubei, Henan and Xinjiang, capitals first, unique ids, Chinese names,
  a globe shape for every province, no Laiwu. Tick rules (a city ticks its province
  and China; unticking a province clears its cities), progress counts, search
  folding, place ids in sync documents and backups, and one-step undo.
- US states: 50 states, D.C. and five territories (listed apart), no cities, a
  capital for every state, a globe shape for every state and D.C.; ticking a state
  ticks the United States; progress counts states and the rest apart.
- Globe names: every province and state has a label point inside its country and a
  land area (the five biggest Chinese provinces are Xinjiang, Inner Mongolia, Tibet,
  Qinghai and Sichuan; Alaska, Texas and California lead the US), the six
  single-city places and D.C. name the city that stands for them, and each
  territory drawn on the globe maps to a place of its sovereign country.
- Deployment: SPA rewrite excludes `/api` and assets; cache headers; env example
  has no `VITE_` secrets; the API entry point returns JSON (never HTML) and does
  not leak keys.

**End-to-end (Playwright, Chromium + SwiftShader WebGL, Pixel 7 profile and a
1366×860 desktop): 61 passing.** `npm run build && npm run test:e2e`

1. The default view is a real WebGL globe; the camera is unchanged while idle.
2. A search transition (Burma → Myanmar) runs once, then the camera is stationary.
   It stays put after closing the panel and after returning from another screen.
3. The zoom buttons and reset settle immediately; a mouse drag rotates and stops on release.
4. Tapping a visible country selects it; tapping a microstate marker (Malta) selects it.
5. Reduced motion gives immediate transitions; with WebGL disabled the 2D map
   fallback works and is selectable.
6. Vatican City, Monaco, San Marino, Liechtenstein, Andorra, Nauru, Tuvalu, Palau,
   Taiwan and Kosovo are selectable.
7. After "Ready for offline use", the app reloads offline, including a direct route
   (`/countries`). Bhutan (never opened before) shows its statistics and both
   attraction lists. Flags changed offline persist after reload. Filter and sort
   work offline.
8. Copy (clipboard contents checked), CSV download (contents checked), backup
   download and restore (merge) all work offline.
9. Clearing all caches leaves travel records intact.
10. The origin is chosen inside Flights and saved as home airport with no
    `/api/flights` POST. It persists after reload. Searching from LHR keeps JFK as
    home, and the active origin is labelled.
11. A search works without a saved home airport. Layover durations and totals are
    shown; Paris CDG + ORY are grouped into one comparison row.
12. Round trip: a provisional "from" price, return selection, then booking options.
13. When the provider reports missing credentials, the page shows filled-in Google
    Flights links (the decoded `tfs` holds SFO, HND and NRT), a copyable summary,
    and no prices; the button then becomes **Search on Google Flights ↗**.
14. Saved results offline are labelled "Saved results · checked …" and are not
    presented as current.
15. Desktop shows a side panel with no horizontal overflow.
16. Offline, pasting a mixed list (numbering, flag emoji, a typo, "Congo", Hong Kong,
    an unknown name) shows the review. Confirming marks 7 countries, and Undo
    reverts all 7.
17. The Overview shows nominal and PPP GDP per capita as separate figures.
18. Two separate browser profiles that mark the same countries in different orders
    get the identical share link, with the data only in the `#` fragment.
19. Opening a shared link shows the map, compares with the viewer's map locally,
    and copies missing countries into it. Invalid and future-version links explain
    the problem.
20. Sharing appears only in Settings (no share buttons on the globe or Countries
    screens).
21. The country-names toggle shows non-overlapping labels, remembers the choice
    after reload, and hides them again.
22. Share as image produces a valid 1080×1350 PNG on the device, with a dated
    file name.
23. The progress chip is at most 44 px tall and opens a details popover (percentage,
    per-region counts) that closes with Escape. The zoom rail is under 140 px tall,
    and the names toggle sits beside the chip rather than in the zoom rail.
24. The offline status on the globe is a dot (at most 36 px) with no text pill; tapping
    it explains the status, Escape closes it, it turns into "Offline" without a
    connection, and Settings still shows "Ready for offline use" in full.
25. Settings ends with the free and open-source notice: the MIT License link, "View
    the code on GitHub" and "Fork and remix" open the public repository in a new tab.
26. First run shows "Where have you been?" with no progress chip; **Find a country**
    focuses search, **Paste your list** opens the paste panel, and after the first
    country is marked (and even un-marked) the intro does not return after reload.
27. The intro can be closed for good without marking anything.
28. The country sheet has one main action (**Mark as visited** → **Visited**, with
    aria-pressed), three tabs (Overview, Explore, Flights), no ISO-codes card, and
    Explore remembers Sights or Heritage; the view is reflected in the URL.
29. Old `tab=history` and `tab=attractions` links open Explore on Heritage and Sights.
30. The country sheet is ivory (#F5F1E8) with dark ink text (#1D262B) and 16 px
    Overview values; Countries and Settings use the same midnight (#0B1118) as the
    globe's navigation bar.
31. Choosing a US passport in Settings shows eTA (UK), eVisa (India), visa on
    arrival (Cambodia), visa required (China), "Visa-free · 90 days" (Japan) and
    "Your passport country" (USA) in the sheet header. Overview explains it and
    shows the dataset date. **Change passport** opens Settings with the picker
    focused, the choice survives a reload, and clearing it removes the badges.
32. With no passport, the sheet's inline picker works offline (Germany → Thailand
    "Visa-free · 60 days", Cambodia visa on arrival).
33. Sync with a new key, between two separate browser profiles and a local test
    relay:
    - Device A creates a key and adds Japan, Peru, a GB passport and Heathrow.
    - The relay holds exactly one kind-30078 event, with a 64-hex `d` tag and a
      NIP-44 v2 payload containing no readable data.
    - Device B, which already had Kenya, pastes the `nsec`. It sees "2 visited,
      1 want to visit", the passport and the home airport.
    - Kenya reaches A, and B removing Japan reaches A live.
    - Signing out keeps the map, or clears the device.
34. A pasted hex key survives a reload and keeps syncing, and a pasted `npub` is
    explained.
35. A NIP-07 browser extension signs and encrypts. There is no "Show secret key",
    and the published copy decrypts with the extension's key.
36. A NIP-46 remote signer by `bunker://` link (connect, get_public_key,
    sign_event, nip44_encrypt). A second device pairs by `nostrconnect://`, as
    Amber would after scanning the QR code, and receives the map.
37. Searching for a country on a phone opens a full-screen page (top of the screen to
    the navigation bar). A real touch swipe scrolls the whole page; the close
    button and tabs stay pinned and the bar shows the name; switching tabs while
    pinned keeps them pinned and starts the tab at its top. The globe's camera and
    the page scroll position don't change. **Show on globe** shrinks the page to a
    small bar, **Details** reopens it, and close removes it.
38. Settings → Display → **Country pages**: Light is the default even on a device in
    dark mode. Dark makes the sheet slate (#111A23) with ivory text (#F5F1E8) and
    survives a reload. Auto follows the device's colour scheme and switches live
    when it changes.
39. With no flight-provider key, **Search on Google Flights ↗** opens a new tab on
    Google Flights (stubbed in the test) whose `tfs` holds SFO, HND, NRT, both
    chosen dates, round trip and business class, with `curr=USD`. No
    `/api/flights` POST is made.
40. **Cities on the globe:** the menu offers Off, Capitals and Biggest cities and
    closes with Escape. Capitals shows only stars; with country names on too, no
    two labels overlap. Biggest cities adds white dots and survives a reload.
    Australia's Overview lists five cities (Sydney first) and *"Canberra · capital ·
    Nth biggest city"*; India's says *"New Delhi · capital · part of Delhi"*; The
    Hague is marked *seat of government*. Offline, Bhutan's Overview lists Thimphu.
41. On desktop the cities menu opens clear of the side navigation and works.
42. **China's Provinces tab:** four tabs on one row; 33 provinces and 0 of 372
    cities to start. Sichuan opens to its 21 cities; ticking Chengdu ticks Sichuan
    and China (*"Chengdu visited · 1 of 21 in Sichuan · China marked as visited"*).
    Beijing counts as a province and a city. The globe shades the two provinces.
    After a reload the tab and counts are kept; unticking Sichuan clears Chengdu
    and one Undo brings both back. Search finds Xi'an from *xian* and Guilin from
    桂林. Offline, the tab opens with every province.
43. Japan has no Provinces tab, even from a link that asks for it.
44. **The United States' States tab** (from a `tab=states` link): 50 states, each
    with its capital, then *D.C. and territories* (D.C. first). Ticking California
    ticks the United States (*"California visited · 1 of 50 states · United States
    marked as visited"*); Puerto Rico counts in *1 of 6 D.C. and territories*;
    *new* finds the four New states; the globe shades California; a reload keeps it.
45. **Province names on the globe:** zoomed out, just *China*; zoomed in, *China*
    gives way to province names (Qinghai, Tibet) in spaced capitals, with borders
    drawn before anything is ticked, no Shanghai yet and no overlaps. Close to
    Shanghai its name appears with 上海 below; zoomed out again, just *China*.
46. **No doubled names:** with cities off, Beijing gets a province name; with the
    Capitals layer on, Beijing's star replaces it. Zoomed in on the US, ticked Texas
    is named in green and Oklahoma isn't.
47. **Names find room:** in a phone view of the western US, California and Washington
    (usual spot off screen) and Arizona, Missouri, Arkansas and North Dakota (beside a
    neighbour's name) are all named, on screen and without overlaps. A touch leaves no
    pop-up on the globe.

## 5. Device-testing limitations

- No physical **Android** or **iPhone** devices, and no WebKit/Safari engine, were
  available. All browser tests ran in headless Chromium with mobile emulation and
  software WebGL (SwiftShader). Real-device frame rates, pinch-zoom feel, Safari's
  Add-to-Home-Screen flow, iOS storage eviction and safe-area rendering on notched
  phones still need hands-on checks.
- **The full-screen country page on iOS Safari** uses ordinary scrolling, with the
  root element's `overscroll-behavior: none` (iOS 16 and later) keeping the page
  from bouncing behind it. It was tested with emulated touch in Chromium only.
- **Pinch-to-zoom** is provided by three.js OrbitControls (two-pointer dolly).
  Wheel zoom and button zoom were tested; pinch was not tested with real touch
  hardware.
- **Install prompts:** the `beforeinstallprompt` capture and the iOS instructions
  are implemented, but a real install could not be tested headlessly.
- The **service-worker update flow** (waiting worker → *Update now* → reload) is
  implemented with Workbox but was not exercised end to end across two deployed
  versions.
- **Live flight provider responses** were not exercised (no key). A smoke test
  with a real key is recommended after deployment.
