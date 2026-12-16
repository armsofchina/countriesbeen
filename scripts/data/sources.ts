/**
 * Every external input used by the reference-data pipeline, with version,
 * licence / reuse terms and the file name used in data/raw/.
 * This list is copied into the bundled source manifest shown in the app.
 */
const NE_TAG = 'v5.1.2';
const NE = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${NE_TAG}/geojson`;

export const SOURCES = {
  wpp: {
    name: 'UN World Population Prospects 2024 — Total population by sex',
    url: 'https://population.un.org/wpp/assets/Excel%20Files/1_Indicator%20(Standard)/CSV_FILES/WPP2024_TotalPopulationBySex.csv.gz',
    file: 'WPP2024_TotalPopulationBySex.csv.gz',
    home: 'https://population.un.org/wpp/',
    license: 'United Nations, DESA, Population Division (2024). Free to use with attribution (CC BY 3.0 IGO).',
  },
  ne50countries: {
    name: `Natural Earth 1:50m Admin 0 – Countries (${NE_TAG})`,
    url: `${NE}/ne_50m_admin_0_countries.geojson`,
    file: `ne_50m_admin_0_countries_${NE_TAG}.geojson`,
    home: 'https://www.naturalearthdata.com/',
    license: 'Public domain (Natural Earth).',
  },
  ne50disputed: {
    name: `Natural Earth 1:50m Admin 0 – Breakaway and disputed areas (${NE_TAG})`,
    url: `${NE}/ne_50m_admin_0_breakaway_disputed_areas.geojson`,
    file: `ne_50m_admin_0_breakaway_disputed_areas_${NE_TAG}.geojson`,
    home: 'https://www.naturalearthdata.com/about/disputed-boundaries-policy/',
    license: 'Public domain (Natural Earth).',
  },
  ne50admin1: {
    name: `Natural Earth 1:50m Admin 1 – States, provinces (${NE_TAG})`,
    url: `${NE}/ne_50m_admin_1_states_provinces.geojson`,
    file: `ne_50m_admin_1_states_provinces_${NE_TAG}.geojson`,
    home: 'https://www.naturalearthdata.com/downloads/50m-cultural-vectors/',
    license: 'Public domain (Natural Earth).',
  },
  worldBankCountries: {
    name: 'World Bank API country list',
    url: 'https://api.worldbank.org/v2/country?format=json&per_page=400',
    file: 'worldbank-countries.json',
    home: 'https://datahelpdesk.worldbank.org/knowledgebase/articles/889392',
    license: 'CC BY 4.0 (World Bank Open Data).',
  },
  worldBankGdp: {
    name: 'World Bank WDI — GDP per capita (current US$), NY.GDP.PCAP.CD',
    url: 'https://api.worldbank.org/v2/country/all/indicator/NY.GDP.PCAP.CD?format=json&per_page=20000&date=2000:2026',
    file: 'worldbank-NY.GDP.PCAP.CD.json',
    home: 'https://data.worldbank.org/indicator/NY.GDP.PCAP.CD',
    license: 'CC BY 4.0 (World Bank Open Data).',
  },
  worldBankGdpPpp: {
    name: 'World Bank WDI — GDP per capita, PPP (current international $), NY.GDP.PCAP.PP.CD',
    url: 'https://api.worldbank.org/v2/country/all/indicator/NY.GDP.PCAP.PP.CD?format=json&per_page=20000&date=2000:2026',
    file: 'worldbank-NY.GDP.PCAP.PP.CD.json',
    home: 'https://data.worldbank.org/indicator/NY.GDP.PCAP.PP.CD',
    license: 'CC BY 4.0 (World Bank Open Data).',
  },
  imfGdpPpp: {
    name: 'IMF World Economic Outlook (DataMapper) — GDP per capita, PPP, current international dollars (PPPPC)',
    url: 'https://www.imf.org/external/datamapper/api/v1/PPPPC',
    file: 'imf-PPPPC.json',
    home: 'https://www.imf.org/external/datamapper/PPPPC@WEO',
    license: 'IMF data: free to use with attribution (IMF Copyright and Usage).',
  },
  imfCountries: {
    name: 'IMF DataMapper country list',
    url: 'https://www.imf.org/external/datamapper/api/v1/countries',
    file: 'imf-countries.json',
    home: 'https://www.imf.org/external/datamapper/',
    license: 'IMF data: free to use with attribution (IMF Copyright and Usage).',
  },
  imfGdp: {
    name: 'IMF World Economic Outlook (DataMapper) — GDP per capita, current prices (NGDPDPC)',
    url: 'https://www.imf.org/external/datamapper/api/v1/NGDPDPC',
    file: 'imf-NGDPDPC.json',
    home: 'https://www.imf.org/external/datamapper/NGDPDPC@WEO',
    license: 'IMF data: free to use with attribution (IMF Copyright and Usage).',
  },
  fhSitemap: {
    name: 'Freedom House sitemap (used to discover 2025 country report URLs)',
    url: 'https://freedomhouse.org/sitemap.xml',
    file: 'fh-sitemap.xml',
    home: 'https://freedomhouse.org/report/freedom-world/2025/uphill-battle-to-safeguard-rights',
    license: 'Freedom House data: free for personal, academic, nonprofit and other limited uses; commercial use or redistribution requires written permission (https://freedomhouse.org/data-request).',
  },
  pewFeature: {
    name: 'Pew Research Center — Religious Composition by Country (2020 estimates)',
    url: 'https://www.pewresearch.org/religion/feature/religious-composition-by-country-2010-2070/',
    file: 'pew-religious-composition-by-country.html',
    home: 'https://www.pewresearch.org/dataset/dataset-of-global-religious-composition-estimates-for-2010-and-2020/',
    license: 'Pew Research Center: use permitted with attribution (pewresearch.org/about/terms-and-conditions).',
  },
  ourAirports: {
    name: 'OurAirports — airports.csv',
    url: 'https://davidmegginson.github.io/ourairports-data/airports.csv',
    file: 'ourairports-airports.csv',
    home: 'https://github.com/davidmegginson/ourairports-data',
    license: 'Public domain (OurAirports).',
  },
  ourAirportsCountries: {
    name: 'OurAirports — countries.csv',
    url: 'https://davidmegginson.github.io/ourairports-data/countries.csv',
    file: 'ourairports-countries.csv',
    home: 'https://github.com/davidmegginson/ourairports-data',
    license: 'Public domain (OurAirports).',
  },
  passportIndex: {
    name: 'Passport Index dataset — visa requirements by passport (tidy, ISO-3)',
    url: 'https://raw.githubusercontent.com/imorte/passport-index-data/main/passport-index-tidy-iso3.csv',
    file: 'passport-index-tidy-iso3.csv',
    home: 'https://github.com/imorte/passport-index-data',
    license: 'MIT License (imorte/passport-index-data), compiled from passportindex.org.',
  },
  passportIndexReadme: {
    name: 'Passport Index dataset — README (dataset date)',
    url: 'https://raw.githubusercontent.com/imorte/passport-index-data/main/README.md',
    file: 'passport-index-README.md',
    home: 'https://github.com/imorte/passport-index-data',
    license: 'MIT License (imorte/passport-index-data).',
  },
  geonamesCities: {
    name: 'GeoNames — cities with a population of 500 or more (cities500)',
    url: 'https://download.geonames.org/export/dump/cities500.zip',
    file: 'geonames-cities500.zip',
    home: 'https://www.geonames.org/',
    license: 'CC BY 4.0 (GeoNames, geonames.org).',
  },
  wikidataSparql: {
    name: 'Wikidata Query Service',
    url: 'https://query.wikidata.org/sparql',
    file: '',
    home: 'https://www.wikidata.org/',
    license: 'Wikidata structured data: CC0 1.0.',
  },
  wikimediaPageviews: {
    name: 'Wikimedia REST API — per-article monthly pageviews (en.wikipedia)',
    url: 'https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article',
    file: '',
    home: 'https://doc.wikimedia.org/generated-data-platform/aqs/analytics-api/',
    license: 'Pageview data: CC0 1.0.',
  },
} as const;

export type SourceKey = keyof typeof SOURCES;
