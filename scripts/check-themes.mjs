#!/usr/bin/env node
/**
 * Checks every palette in src/lib/themes.ts for readable contrast (WCAG AA).
 * Run: npm run check:themes
 */
import { readFile } from 'node:fs/promises';

const src = await readFile(new URL('../src/lib/themes.ts', import.meta.url), 'utf8');
const block = src.slice(src.indexOf('export const themes'), src.indexOf('} as const'));
const themes = {};
for (const [, name, body] of block.matchAll(/'?([\w-]+)'?:\s*\{([^}]*)\}/g)) {
  const get = (k) => body.match(new RegExp(`${k}:\\s*'(#[0-9A-Fa-f]{6})'`))?.[1];
  themes[name] = { brand: get('brand'), brandDark: get('brandDark'), brandLight: get('brandLight'), page: get('page') };
}

const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

const HERO_DARK = '#0F172A'; // slate-900, behind the hero's small labels
let failed = false;
for (const [name, t] of Object.entries(themes)) {
  const checks = [
    ['white text on brand', ratio('#FFFFFF', t.brand)],
    ['white text on brandDark', ratio('#FFFFFF', t.brandDark)],
    ['brand text on page', ratio(t.brand, t.page)],
    ['brand text on white', ratio(t.brand, '#FFFFFF')],
    ['brandLight text on hero', ratio(t.brandLight, HERO_DARK)],
  ];
  const bad = checks.filter(([, r]) => r < 4.5);
  console.log(`${bad.length ? '✗' : '✓'} ${name}: ` + checks.map(([k, r]) => `${k} ${r.toFixed(1)}`).join(', '));
  if (bad.length) failed = true;
}
process.exit(failed ? 1 : 0);
