/**
 * Cloudflare Worker for the AAS website.
 *
 * Serves the static site (dist/) and adds:
 *   POST /api/abstracts        – abstract submission from /submit-abstract
 *   GET  /organizers           – submissions list (password protected)
 *   GET  /organizers/export.csv
 *   POST /organizers/delete    – hide a submission (e.g. a test or duplicate)
 *
 * Settings (open/closed, deadline, word limit, sections, award categories)
 * come from src/content/upcoming-meeting.json, edited in Pages CMS.
 *
 * Cloudflare setup (see README):
 *   DB                    D1 database binding (wrangler.jsonc)
 *   TURNSTILE_SECRET_KEY  secret: spam check
 *   ORGANIZER_PASSWORD    secret: password for /organizers
 */
import meeting from '../src/content/upcoming-meeting.json';

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  TURNSTILE_SECRET_KEY?: string;
  ORGANIZER_PASSWORD?: string;
}

type Settings = {
  open?: boolean;
  deadline?: string;
  wordLimit?: number;
  sections?: string[];
  awardCategories?: string[];
};
const settings: Settings = (meeting as { abstracts?: Settings }).abstracts ?? {};
const YEAR = Number((meeting as { year: number }).year);
const PREFIX = `AAS${String(YEAR).slice(-2)}`;

/** Same security headers as public/_headers, for responses the Worker builds itself. */
const SECURITY_HEADERS: Record<string, string> = {
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};
/** Organizer page: its own small inline style and confirm() script only. */
const ORGANIZER_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const API_CSP = "default-src 'none'; frame-ancestors 'none'";

function secure(response: Response, csp?: string): Response {
  const res = new Response(response.body, response);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.headers.set(k, v);
  if (csp) res.headers.set('Content-Security-Policy', csp);
  return res;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return secure(await route(request, env, url), API_CSP);
    if (url.pathname === '/organizers' || url.pathname.startsWith('/organizers/'))
      return secure(await route(request, env, url), ORGANIZER_CSP);
    return secure(await route(request, env, url));
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env, url: URL): Promise<Response> {
    try {
      if (url.pathname === '/api/abstracts' && request.method === 'POST') return await submit(request, env);
      if (url.pathname === '/organizers' || url.pathname.startsWith('/organizers/')) {
        const denied = await checkOrganizer(request, env);
        if (denied) return denied;
        if (url.pathname === '/organizers/export.csv') return await exportCsv(env);
        if (url.pathname === '/organizers/delete' && request.method === 'POST') return await remove(request, env);
        return await organizerPage(env, url);
      }
      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error(err);
      return json({ error: 'Something went wrong on our side. Please try again in a few minutes.' }, 500);
    }
}

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------

let schemaReady = false;
async function ensureSchema(db: D1Database) {
  if (schemaReady) return;
  await db.exec(
    'CREATE TABLE IF NOT EXISTS submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT UNIQUE NOT NULL, meeting_year INTEGER NOT NULL, created_at TEXT NOT NULL, presenter_name TEXT NOT NULL, presenter_email TEXT NOT NULL, presenter_institution TEXT NOT NULL, coauthors TEXT, title TEXT NOT NULL, section TEXT, presentation_type TEXT NOT NULL, student_status TEXT NOT NULL, award_competition INTEGER NOT NULL DEFAULT 0, award_category TEXT, advisor_name TEXT, advisor_email TEXT, abstract TEXT NOT NULL, word_count INTEGER NOT NULL, equipment TEXT, deleted INTEGER NOT NULL DEFAULT 0)',
  );
  await db.exec(
    'CREATE TABLE IF NOT EXISTS login_failures (client TEXT NOT NULL, at INTEGER NOT NULL)',
  );
  schemaReady = true;
}

const COLUMNS = [
  ['ref', 'Reference'], ['created_at', 'Submitted (UTC)'], ['presenter_name', 'Presenting author'],
  ['presenter_email', 'Email'], ['presenter_institution', 'Institution'], ['coauthors', 'Co-authors'],
  ['title', 'Title'], ['section', 'Section'], ['presentation_type', 'Type'], ['student_status', 'Student status'],
  ['award_competition', 'Award competition'], ['award_category', 'Award category'], ['advisor_name', 'Advisor'],
  ['advisor_email', 'Advisor email'], ['word_count', 'Words'], ['abstract', 'Abstract'], ['equipment', 'Equipment needs'],
] as const;

// ---------------------------------------------------------------------------
// Submission
// ---------------------------------------------------------------------------

/** End of the deadline day in Arkansas (Central time); 06:00 UTC next day is close enough year-round. */
function isPastDeadline(now = new Date()) {
  if (!settings.deadline) return false;
  const end = new Date(`${settings.deadline}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  end.setUTCHours(6);
  return now > end;
}

const countWords = (text: string) => (text.trim().match(/\S+/g) ?? []).length;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function submit(request: Request, env: Env): Promise<Response> {
  if (!settings.open) return json({ error: 'Abstract submission is not open.' }, 403);
  if (isPastDeadline()) return json({ error: 'The abstract deadline has passed.' }, 403);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid submission.' }, 400);
  }
  const str = (k: string, max = 500) => (typeof body[k] === 'string' ? (body[k] as string).trim().slice(0, max) : '');

  const data = {
    presenter_name: str('presenterName', 200),
    presenter_email: str('presenterEmail', 200),
    presenter_institution: str('presenterInstitution', 300),
    coauthors: str('coauthors', 2000),
    title: str('title', 400),
    section: str('section', 200),
    presentation_type: str('presentationType', 20),
    student_status: str('studentStatus', 20),
    award_competition: body.awardCompetition === true ? 1 : 0,
    award_category: str('awardCategory', 200),
    advisor_name: str('advisorName', 200),
    advisor_email: str('advisorEmail', 200),
    abstract: str('abstract', 20000),
    equipment: str('equipment', 1000),
  };

  // Validate
  const errors: string[] = [];
  if (!data.presenter_name) errors.push('Presenting author name is required.');
  if (!EMAIL.test(data.presenter_email)) errors.push('A valid email address is required.');
  if (!data.presenter_institution) errors.push('Institution is required.');
  if (!data.title) errors.push('Title is required.');
  if (settings.sections?.length && !settings.sections.includes(data.section)) errors.push('Choose a section.');
  if (!settings.sections?.length) data.section = '';
  if (!['oral', 'poster'].includes(data.presentation_type)) errors.push('Choose oral or poster.');
  if (!['undergraduate', 'graduate', 'none'].includes(data.student_status)) errors.push('Choose your student status.');
  if (data.student_status === 'none') {
    data.award_competition = 0;
    data.advisor_name = '';
    data.advisor_email = '';
  } else {
    if (!data.advisor_name) errors.push('Faculty advisor name is required for student presenters.');
    if (data.advisor_email && !EMAIL.test(data.advisor_email)) errors.push('Advisor email is not valid.');
  }
  if (data.award_competition && settings.awardCategories?.length) {
    if (!settings.awardCategories.includes(data.award_category)) errors.push('Choose an award category.');
  } else {
    data.award_category = '';
  }
  const words = countWords(data.abstract);
  if (!words) errors.push('Abstract text is required.');
  const limit = settings.wordLimit ?? 250;
  if (words > limit) errors.push(`The abstract has ${words} words; the limit is ${limit}.`);
  if (errors.length) return json({ error: errors.join(' ') }, 400);

  // Spam check (Cloudflare Turnstile). Skipped only when testing on this computer.
  const host = new URL(request.url).hostname;
  if (host !== 'localhost' && host !== '127.0.0.1') {
    if (!env.TURNSTILE_SECRET_KEY) return json({ error: 'The form is not fully set up yet (spam check). Please contact the organizers.' }, 503);
    const form = new FormData();
    form.append('secret', env.TURNSTILE_SECRET_KEY);
    form.append('response', str('turnstileToken', 4000));
    const ip = request.headers.get('CF-Connecting-IP');
    if (ip) form.append('remoteip', ip);
    const verify = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    const outcome = (await verify.json()) as { success?: boolean };
    if (!outcome.success) return json({ error: 'The spam check failed. Please reload the page and try again.' }, 400);
  }

  await ensureSchema(env.DB);

  // Same title from the same email this year = probably a double click.
  const dup = await env.DB.prepare(
    'SELECT ref FROM submissions WHERE deleted = 0 AND meeting_year = ? AND lower(presenter_email) = lower(?) AND lower(title) = lower(?)',
  ).bind(YEAR, data.presenter_email, data.title).first<{ ref: string }>();
  if (dup) return json({ ref: dup.ref, duplicate: true });

  for (let attempt = 0; attempt < 5; attempt++) {
    // Next number after the highest used this year (deleted rows count too), so numbers are never reused.
    const row = await env.DB.prepare('SELECT MAX(CAST(substr(ref, -4) AS INTEGER)) AS n FROM submissions WHERE meeting_year = ?').bind(YEAR).first<{ n: number | null }>();
    const ref = `${PREFIX}-${String((row?.n ?? 0) + 1 + attempt).padStart(4, '0')}`;
    try {
      await env.DB.prepare(
        `INSERT INTO submissions (ref, meeting_year, created_at, ${Object.keys(data).join(', ')}, word_count) VALUES (?, ?, ?, ${Object.keys(data).map(() => '?').join(', ')}, ?)`,
      ).bind(ref, YEAR, new Date().toISOString(), ...Object.values(data), words).run();
      return json({ ref });
    } catch (err) {
      if (!String(err).includes('UNIQUE')) throw err;
    }
  }
  return json({ error: 'Please try submitting again.' }, 409);
}

// ---------------------------------------------------------------------------
// Organizers
// ---------------------------------------------------------------------------

/** Wrong passwords allowed per visitor before a lockout, and the lockout length. */
const MAX_FAILURES = 5;
const LOCKOUT_MINUTES = 15;

/** A one-way fingerprint of the visitor's IP address, so raw addresses are never stored. */
async function clientId(request: Request) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`aas-organizers:${ip}`));
  return [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function checkOrganizer(request: Request, env: Env): Promise<Response | null> {
  if (!env.ORGANIZER_PASSWORD) return new Response('The organizer page is not set up yet (no password configured).', { status: 503 });
  await ensureSchema(env.DB);
  const client = await clientId(request);
  const since = Date.now() - LOCKOUT_MINUTES * 60_000;
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_failures WHERE client = ? AND at > ?')
    .bind(client, since).first<{ n: number }>();
  if ((recent?.n ?? 0) >= MAX_FAILURES) {
    return new Response(`Too many wrong passwords. Try again in ${LOCKOUT_MINUTES} minutes.`, {
      status: 429,
      headers: { 'Retry-After': String(LOCKOUT_MINUTES * 60) },
    });
  }

  const header = request.headers.get('Authorization') ?? '';
  let password = '';
  try {
    password = header.startsWith('Basic ') ? atob(header.slice(6)).split(':').slice(1).join(':') : '';
  } catch {
    /* malformed header */
  }
  if (password && timingSafeEqual(password, env.ORGANIZER_PASSWORD)) return null;

  // Only a wrong password counts as a failure (the browser's first visit sends none).
  if (password) {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO login_failures (client, at) VALUES (?, ?)').bind(client, Date.now()),
      env.DB.prepare('DELETE FROM login_failures WHERE at < ?').bind(Date.now() - 24 * 3600_000),
    ]);
  }
  return new Response('Organizer password required.', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="AAS organizers", charset="UTF-8"' },
  });
}

function timingSafeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

async function listSubmissions(env: Env, year?: number) {
  await ensureSchema(env.DB);
  const q = year
    ? env.DB.prepare('SELECT * FROM submissions WHERE deleted = 0 AND meeting_year = ? ORDER BY id').bind(year)
    : env.DB.prepare('SELECT * FROM submissions WHERE deleted = 0 ORDER BY id');
  return (await q.all<Record<string, string | number | null>>()).results;
}

async function exportCsv(env: Env) {
  const rows = await listSubmissions(env, YEAR);
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    // Quote, and neutralise spreadsheet formulas.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const lines = [
    COLUMNS.map(([, label]) => cell(label)).join(','),
    ...rows.map((r) => COLUMNS.map(([key]) => cell(key === 'award_competition' ? (r[key] ? 'Yes' : 'No') : r[key])).join(',')),
  ];
  return new Response('﻿' + lines.join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="aas-${YEAR}-abstracts.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}

async function remove(request: Request, env: Env) {
  // Only accept deletes sent from the organizer page itself (blocks cross-site requests).
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return new Response('Forbidden', { status: 403 });
  const form = await request.formData();
  const ref = String(form.get('ref') ?? '');
  await ensureSchema(env.DB);
  // Hidden rather than erased: the reference number is never reused, and a mistake can be undone in the database.
  await env.DB.prepare('UPDATE submissions SET deleted = 1 WHERE ref = ?').bind(ref).run();
  return new Response(null, { status: 303, headers: { Location: `/organizers?deleted=${encodeURIComponent(ref)}` } });
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

async function organizerPage(env: Env, url: URL) {
  const rows = await listSubmissions(env, YEAR);
  const deleted = url.searchParams.get('deleted');
  const status = !settings.open ? 'closed (turned off in Pages CMS)' : isPastDeadline() ? 'closed (deadline passed)' : 'open';
  const items = rows
    .map(
      (r) => `<details><summary><b>${esc(r.ref)}</b> · ${esc(r.title)} <span class="muted">— ${esc(r.presenter_name)}, ${esc(r.presenter_institution)} · ${esc(r.presentation_type)}${r.section ? ' · ' + esc(r.section) : ''}</span></summary>
<dl>${COLUMNS.filter(([k]) => !['ref', 'title', 'abstract'].includes(k))
        .map(([k, label]) => `<dt>${label}</dt><dd>${esc(k === 'award_competition' ? (r[k] ? 'Yes' : 'No') : r[k]) || '—'}</dd>`)
        .join('')}</dl>
<p class="abstract">${esc(r.abstract)}</p>
<form method="post" action="/organizers/delete" onsubmit="return confirm('Remove ${esc(r.ref)} from the list and the spreadsheet?')"><input type="hidden" name="ref" value="${esc(r.ref)}"><button>Remove this submission</button></form>
</details>`,
    )
    .join('\n');

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Abstract submissions ${YEAR} | AAS organizers</title>
<style>body{font:15px/1.6 system-ui,sans-serif;max-width:960px;margin:0 auto;padding:24px;color:#0f172a;background:#f8fafc}h1{font-family:Georgia,serif;margin:0 0 4px}.muted{color:#64748b;font-weight:400}.bar{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:16px 0 24px}a.btn{background:#0f172a;color:#fff;padding:8px 14px;border-radius:8px;text-decoration:none;font-weight:600}details{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:12px 16px;margin:10px 0}summary{cursor:pointer}dl{display:grid;grid-template-columns:180px 1fr;gap:4px 12px;margin:12px 0;font-size:14px}dt{color:#64748b}dd{margin:0}.abstract{white-space:pre-wrap;background:#f8fafc;border-radius:8px;padding:12px}button{background:#fff;border:1px solid #b91c1c;color:#b91c1c;border-radius:6px;padding:4px 10px;cursor:pointer}.note{background:#ecfdf5;border:1px solid #a7f3d0;padding:8px 12px;border-radius:8px}</style></head>
<body><h1>Abstract submissions, ${esc(meeting.edition)} (${YEAR})</h1>
<p class="muted">${rows.length} submission${rows.length === 1 ? '' : 's'} · Submission is currently <b>${status}</b>${settings.deadline ? ` · Deadline ${esc(settings.deadline)}` : ''}</p>
${deleted ? `<p class="note">Removed ${esc(deleted)}.</p>` : ''}
<div class="bar"><a class="btn" href="/organizers/export.csv">Download spreadsheet (CSV)</a><a href="/">Back to the website</a></div>
${items || '<p>No submissions yet.</p>'}
</body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
