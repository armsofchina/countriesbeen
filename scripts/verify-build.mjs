// Post-build checks: the service worker precaches the reference datasets and
// the app shell, keeps /api out of the navigation fallback, and no precached
// file exceeds the configured size limit.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dist = 'dist';
const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
const assets = readdirSync(join(dist, 'assets'));
const problems = [];
for (const prefix of ['geometry.topo', 'airports', 'attractions', 'sources']) {
  const file = assets.find((f) => f.startsWith(prefix) && f.endsWith('.json'));
  if (!file) problems.push(`missing emitted dataset ${prefix}*.json`);
  else if (!sw.includes(`assets/${file}`)) problems.push(`dataset ${file} is not precached`);
}
if (!sw.includes('index.html')) problems.push('index.html is not precached');
if (!/denylist:\[\/\^\\\/api\\\/\/\]/.test(sw.replace(/\s/g, ''))) problems.push('navigation fallback does not deny /api/');
const limit = 4 * 1024 * 1024;
for (const f of assets) {
  const size = statSync(join(dist, 'assets', f)).size;
  if (size > limit) problems.push(`${f} (${size} bytes) exceeds the precache size limit`);
}
if (problems.length) {
  console.error('Build verification failed:\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log(`Build verified: ${assets.length} assets, datasets precached, /api excluded from app-shell fallback.`);
