// Renders public/favicon.svg to the PNG icons referenced by the manifest.
// Uses the Chromium that ships with Playwright (no image libraries required).
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';

const svg = readFileSync('public/favicon.svg', 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
mkdirSync('public/icons', { recursive: true });
const targets = [
  ['public/icons/icon-192.png', 192, false],
  ['public/icons/icon-512.png', 512, false],
  ['public/icons/apple-touch-icon.png', 180, true],
  ['public/icons/maskable-512.png', 512, true],
];
for (const [file, size, fullBleed] of targets) {
  // Maskable/Apple icons: full-bleed background with content inside the 80% safe zone.
  const inner = fullBleed ? Math.round(size * 0.8) : size;
  const html = `<html><body style="margin:0;background:${fullBleed ? '#07111f' : 'transparent'};width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center">
    <div style="width:${inner}px;height:${inner}px">${svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</div></body></html>`;
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(html);
  await page.screenshot({ path: file, omitBackground: !fullBleed });
  console.log('wrote', file);
}
await browser.close();
