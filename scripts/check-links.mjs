#!/usr/bin/env node
/**
 * Link checker for the built site (run after `npm run build`).
 *
 *   node scripts/check-links.mjs             internal links only: pages and uploaded files
 *   node scripts/check-links.mjs --external  also checks outside links (ScholarWorks, university sites…)
 *
 * Exits with code 1 if any link is broken.
 */
import { readdir, readFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const DIST = join(process.cwd(), 'dist');
const checkExternal = process.argv.includes('--external');

async function htmlFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await htmlFiles(path)));
    else if (entry.name.endsWith('.html')) out.push(path);
  }
  return out;
}

function internalTargetExists(url) {
  const path = decodeURI(url.split(/[?#]/)[0]);
  const base = join(DIST, path);
  return (
    (existsSync(base) && statSync(base).isFile()) ||
    existsSync(join(base, 'index.html')) ||
    existsSync(`${base}.html`)
  );
}

async function externalStatus(url) {
  const opts = { redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'Mozilla/5.0 (AAS link checker)' } };
  try {
    let res = await fetch(url, { ...opts, method: 'HEAD' });
    if (res.status >= 400) res = await fetch(url, { ...opts, method: 'GET' });
    return res.status;
  } catch (err) {
    return err.name === 'TimeoutError' ? 'timeout' : 'unreachable';
  }
}

if (!existsSync(DIST)) {
  console.error('dist/ not found. Run `npm run build` first.');
  process.exit(1);
}

const internal = new Map(); // url -> pages that use it
const external = new Map();
const attr = /\s(?:href|src)="([^"]+)"/g;

for (const file of await htmlFiles(DIST)) {
  const page = '/' + relative(DIST, file).replace(/index\.html$/, '');
  const html = await readFile(file, 'utf8');
  for (const [, raw] of html.matchAll(attr)) {
    const url = raw.replaceAll('&amp;', '&');
    if (/^(mailto:|tel:|#|data:|javascript:)/.test(url)) continue;
    const bucket = /^https?:\/\//.test(url) ? external : url.startsWith('/') ? internal : null;
    if (!bucket) continue;
    if (!bucket.has(url)) bucket.set(url, new Set());
    bucket.get(url).add(page);
  }
}

const broken = [];
for (const [url, pages] of internal) {
  if (!internalTargetExists(url)) broken.push({ url, pages, status: 'missing' });
}

const softFail = []; // sites that block automated checks (403/429): reported, not failed
if (checkExternal) {
  const urls = [...external.keys()];
  for (let i = 0; i < urls.length; i += 8) {
    await Promise.all(
      urls.slice(i, i + 8).map(async (url) => {
        const status = await externalStatus(url);
        if (status === 403 || status === 429) softFail.push({ url, status });
        else if (typeof status !== 'number' || status >= 400)
          broken.push({ url, pages: external.get(url), status });
      }),
    );
  }
}

console.log(
  `Checked ${internal.size} internal link(s)` +
    (checkExternal ? ` and ${external.size} external link(s).` : '. (Run with --external to check outside sites too.)'),
);
for (const { url, status } of softFail) console.log(`  ? ${url} (HTTP ${status}; site blocks automated checks, verify by hand)`);

if (broken.length) {
  console.error(`\n✗ ${broken.length} broken link(s):`);
  for (const { url, pages, status } of broken)
    console.error(`  • ${url} [${status}] on ${[...pages].join(', ')}`);
  process.exit(1);
}
console.log('✓ No broken links.');
