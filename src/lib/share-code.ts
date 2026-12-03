/**
 * Privacy-preserving share codes.
 *
 * A share link carries ONLY the set of countries, packed as a bitset over a
 * frozen, versioned list of destination ids. There is no account, name, device
 * id, timestamp or randomness, so:
 *  - two people with exactly the same countries get exactly the same link;
 *  - nothing is stored on a server (the link is the data);
 *  - the code lives after "#" in the URL, which browsers never send to the server.
 *
 * Format:  v1.<visited>            visited countries only
 *          v1.<visited>.<want>     visited + want-to-visit (opt-in)
 * Each part is base64url (no padding) of a little-endian bitset over SHARE_V1_IDS,
 * with trailing zero bytes removed (canonical form). An empty set is "0".
 *
 * Never reorder SHARE_V1_IDS: old links would decode to the wrong countries.
 * If the core list changes, add SHARE_V2_IDS and a "v2" prefix instead.
 */

/** v1 order: the 197 core destination ids, sorted alphabetically (frozen). */
export const SHARE_V1_IDS: readonly string[] = [
  'afg', 'ago', 'alb', 'and', 'are', 'arg', 'arm', 'atg', 'aus', 'aut', 'aze', 'bdi', 'bel', 'ben', 'bfa', 'bgd',
  'bgr', 'bhr', 'bhs', 'bih', 'blr', 'blz', 'bol', 'bra', 'brb', 'brn', 'btn', 'bwa', 'caf', 'can', 'che', 'chl',
  'chn', 'civ', 'cmr', 'cod', 'cog', 'col', 'com', 'cpv', 'cri', 'cub', 'cyp', 'cze', 'deu', 'dji', 'dma', 'dnk',
  'dom', 'dza', 'ecu', 'egy', 'eri', 'esp', 'est', 'eth', 'fin', 'fji', 'fra', 'fsm', 'gab', 'gbr', 'geo', 'gha',
  'gin', 'gmb', 'gnb', 'gnq', 'grc', 'grd', 'gtm', 'guy', 'hnd', 'hrv', 'hti', 'hun', 'idn', 'ind', 'irl', 'irn',
  'irq', 'isl', 'isr', 'ita', 'jam', 'jor', 'jpn', 'kaz', 'ken', 'kgz', 'khm', 'kir', 'kna', 'kor', 'kwt', 'lao',
  'lbn', 'lbr', 'lby', 'lca', 'lie', 'lka', 'lso', 'ltu', 'lux', 'lva', 'mar', 'mco', 'mda', 'mdg', 'mdv', 'mex',
  'mhl', 'mkd', 'mli', 'mlt', 'mmr', 'mne', 'mng', 'moz', 'mrt', 'mus', 'mwi', 'mys', 'nam', 'ner', 'nga', 'nic',
  'nld', 'nor', 'npl', 'nru', 'nzl', 'omn', 'pak', 'pan', 'per', 'phl', 'plw', 'png', 'pol', 'prk', 'prt', 'pry',
  'pse', 'qat', 'rou', 'rus', 'rwa', 'sau', 'sdn', 'sen', 'sgp', 'slb', 'sle', 'slv', 'smr', 'som', 'srb', 'ssd',
  'stp', 'sur', 'svk', 'svn', 'swe', 'swz', 'syc', 'syr', 'tcd', 'tgo', 'tha', 'tjk', 'tkm', 'tls', 'ton', 'tto',
  'tun', 'tur', 'tuv', 'twn', 'tza', 'uga', 'ukr', 'ury', 'usa', 'uzb', 'vat', 'vct', 'ven', 'vnm', 'vut', 'wsm',
  'xkx', 'yem', 'zaf', 'zmb', 'zwe',
];

const V1_INDEX = new Map(SHARE_V1_IDS.map((id, i) => [id, i]));
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function toBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = Math.ceil(((Math.min(3, bytes.length - i)) * 8) / 6);
    for (let c = 0; c < chars; c++) out += B64[(n >> (18 - 6 * c)) & 63];
  }
  return out;
}

function fromBase64Url(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('Invalid characters in share code.');
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i += 4) {
    const chunk = s.slice(i, i + 4);
    let n = 0;
    for (let c = 0; c < 4; c++) n = (n << 6) | (c < chunk.length ? B64.indexOf(chunk[c]) : 0);
    const count = Math.floor((chunk.length * 6) / 8);
    for (let b = 0; b < count; b++) bytes.push((n >> (16 - 8 * b)) & 255);
  }
  return new Uint8Array(bytes);
}

function encodeSet(ids: Iterable<string>): string {
  const bytes = new Uint8Array(Math.ceil(SHARE_V1_IDS.length / 8));
  for (const id of ids) {
    const i = V1_INDEX.get(id);
    if (i != null) bytes[i >> 3] |= 1 << (i & 7);
  }
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return end === 0 ? '0' : toBase64Url(bytes.subarray(0, end));
}

function decodeSet(part: string): string[] {
  if (part === '0') return [];
  const bytes = fromBase64Url(part);
  if (bytes.length > Math.ceil(SHARE_V1_IDS.length / 8)) throw new Error('Share code is too long.');
  if (bytes.length && bytes[bytes.length - 1] === 0) throw new Error('Share code is not in canonical form.');
  const ids: string[] = [];
  for (let i = 0; i < bytes.length * 8; i++) {
    if (bytes[i >> 3] & (1 << (i & 7))) {
      if (i >= SHARE_V1_IDS.length) throw new Error('Share code refers to an unknown country.');
      ids.push(SHARE_V1_IDS[i]);
    }
  }
  return ids;
}

export interface SharedMap {
  version: 1;
  visited: string[];
  /** null when the sharer did not include a wish list. */
  want: string[] | null;
}

/** Canonical share code: identical sets always give identical codes, regardless of input order. */
export function encodeShareCode(visited: Iterable<string>, want?: Iterable<string> | null): string {
  const v = encodeSet(visited);
  return want ? `v1.${v}.${encodeSet(want)}` : `v1.${v}`;
}

export function decodeShareCode(raw: string): SharedMap {
  const code = decodeURIComponent(raw.trim().replace(/^#/, ''));
  const parts = code.split('.');
  if (parts[0] !== 'v1') {
    throw new Error(/^v\d+$/.test(parts[0]) ? 'This link was made by a newer version of the app. Update the app and try again.' : 'This is not a valid share link.');
  }
  if (parts.length < 2 || parts.length > 3 || parts.slice(1).some((p) => !p)) throw new Error('This is not a valid share link.');
  return { version: 1, visited: decodeSet(parts[1]), want: parts.length === 3 ? decodeSet(parts[2]) : null };
}

export const SHARE_PATH = '/shared';

/** The country set goes in the fragment (#…), which is never sent to the server. */
export function shareUrl(origin: string, code: string): string {
  return `${origin.replace(/\/$/, '')}${SHARE_PATH}#${code}`;
}
