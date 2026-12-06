/**
 * Validated site content.
 *
 * Every page imports its content from here instead of reading the JSON files
 * in src/content/ directly. Each file is checked against a schema when the
 * site builds:
 *
 *  - ERRORS (missing required field, malformed email or link, uploaded file
 *    that doesn't exist) stop the build. Cloudflare then keeps serving the
 *    last good version of the site, and the build log says what to fix.
 *  - WARNINGS (placeholder text such as "Dr. Section Chair Name", "#...placeholder"
 *    payment links) are printed in the build log but do not block deployment.
 *
 * When you add a field in .pages.yml, add it to the matching schema below.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'astro/zod';
import { defaultTheme, themeNames } from './themes';
import { TURNSTILE_SITE_KEY, TURNSTILE_TEST_KEY } from './settings';

import siteJson from '../content/site.json';
import homeJson from '../content/home.json';
import upcomingMeetingJson from '../content/upcoming-meeting.json';
import meetingsArchiveJson from '../content/meetings-archive.json';
import journalJson from '../content/journal.json';
import newsletterJson from '../content/newsletter.json';
import historyJson from '../content/history.json';
import membershipJson from '../content/membership.json';
import aboutJson from '../content/about.json';

// ---------------------------------------------------------------------------
// Field types
// ---------------------------------------------------------------------------

/** Pages CMS may save a cleared field as "" or null — treat both as "not set". */
const blankToUndefined = (v: unknown) => {
  if (typeof v === 'string') v = v.trim();
  return v === '' || v === null ? undefined : v;
};
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(blankToUndefined, schema.optional());

const PLACEHOLDER = /\bplaceholder\b|lorem ipsum|\b(chair|editor|speaker|president|member|person|contact)\s+name\b/i;

/** Required text. Trims stray spaces. */
const text = z
  .string({ error: 'This field is required.' })
  .trim()
  .min(1, 'This field is required and cannot be empty.');

const email = z
  .string()
  .trim()
  .pipe(z.email('Not a valid email address (one address per entry, no commas).'));

/** One address or a list of addresses; always returned as a list. */
const emails = z.preprocess(
  (v) => (typeof v === 'string' ? [v] : v),
  z.array(email).min(1),
);

/**
 * A link: a full web address (https://…), an email link (mailto:…), a page on
 * this site (/meetings), or an uploaded file (/uploads/…). Uploaded files must
 * actually exist in public/uploads, or the build stops.
 */
const link = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    if (value.startsWith('#')) return; // placeholder link — reported as a warning below
    if (value.startsWith('/')) {
      if (value.startsWith('/uploads/')) {
        const file = join(process.cwd(), 'public', decodeURI(value.split(/[?#]/)[0]));
        if (!existsSync(file)) {
          ctx.addIssue({
            code: 'custom',
            message: `Uploaded file not found: ${value}. Re-upload it in Pages CMS or fix the file name.`,
          });
        }
      }
      return;
    }
    if (value.startsWith('mailto:')) return;
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error();
    } catch {
      ctx.addIssue({
        code: 'custom',
        message: `"${value}" is not a valid link. Use a full address starting with https://, or upload a file.`,
      });
    }
  });

const year = z.coerce.number().int().min(1900).max(2200);

// ---------------------------------------------------------------------------
// One schema per content file (mirrors .pages.yml)
// ---------------------------------------------------------------------------

const siteSchema = z.object({
  organizationName: text,
  foundedYear: year,
  contactEmail: email,
  scholarworksUrl: link,
  footerNote: optional(z.string()),
  theme: z.preprocess(
    blankToUndefined,
    z.enum(themeNames, { error: 'Choose one of the colour themes listed in Pages CMS.' }).default(defaultTheme),
  ),
});

const homeSchema = z.object({
  heroBadge: optional(z.string()),
  heroTitle: text,
  heroSubtitle: optional(z.string()),
  overviewHeading: optional(z.string()),
  overviewBody: optional(z.string()),
  journalHighlightTitle: optional(z.string()),
  journalHighlightText: optional(z.string()),
  quickStats: z.array(z.object({ value: text, label: text })).default([]),
});

const upcomingMeetingSchema = z.object({
  edition: text,
  year,
  hostUniversity: text,
  location: optional(z.string()),
  dates: optional(z.string()),
  scheduleNote: optional(z.string()),
  registrationDeadline: optional(z.string()),
  meetingWebsiteUrl: optional(link),
  registerUrl: optional(link),
  scheduleUrl: optional(link),
  contactName: optional(text),
  contactEmail: optional(email),
  undergradResearchDeadline: optional(z.string()),
  undergradResearchFormUrl: optional(link),
  hostGuidelinesUrl: optional(link),
  keynoteSpeaker: optional(z.string()),
  keynoteTitle: optional(z.string()),
  overview: optional(z.string()),
  studentAwards: optional(z.string()),
  abstracts: z
    .object({
      open: z.boolean().default(false),
      deadline: optional(
        z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'Pick the deadline with the date picker.').transform((d) => d.slice(0, 10)),
      ),
      wordLimit: z.preprocess(blankToUndefined, z.coerce.number().int().min(50).max(2000).default(250)),
      sections: z.array(z.string().trim().min(1)).default([]),
      awardCategories: z.array(z.string().trim().min(1)).default([]),
      instructions: optional(z.string()),
    })
    .default({ open: false, wordLimit: 250, sections: [], awardCategories: [] })
    .transform((a) => ({
      ...a,
      /** e.g. "March 15, 2027" */
      deadlineText: a.deadline
        ? new Date(`${a.deadline}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
        : undefined,
    })),
});

const meetingsArchiveSchema = z.object({
  meetings: z.array(
    z.object({
      year,
      edition: text,
      dates: optional(z.string()),
      hostUniversity: text,
      location: optional(z.string()),
      notes: optional(z.string()),
      reportUrl: optional(link),
    }),
  ),
});

const journalSchema = z.object({
  title: text,
  overview: optional(z.string()),
  scholarworksUrl: link,
  editorName: optional(text),
  editorTitle: optional(z.string()),
  editorInstitution: optional(z.string()),
  editorEmail: optional(emails),
  submissionGuidelines: optional(z.string()),
  featuredVolumes: z
    .array(z.object({ volume: text, year, url: link }))
    .default([]),
});

const newsletterSchema = z.object({
  title: text,
  intro: optional(z.string()),
  currentNewsletter: z.object({
    year,
    label: text,
    publishedDate: optional(z.string()),
    pdfUrl: optional(link),
  }),
  studentGrant: optional(
    z.object({
      show: z.boolean().default(false),
      badge: optional(z.string()),
      title: optional(z.string()),
      description: optional(z.string()),
      fundingAmount: optional(z.string()),
      receiptDeadline: optional(z.string()),
      contactName: optional(text),
      contactEmail: optional(email),
      contactPhone: optional(z.string()),
      applicationFormUrl: optional(link),
    }),
  ),
  archiveEditions: z
    .array(z.object({ year, label: text, pdfUrl: optional(link) }))
    .default([]),
});

const historySchema = z.object({
  title: text,
  objectives: optional(z.string()),
  governanceDocuments: z
    .array(z.object({ title: text, description: optional(z.string()), fileUrl: optional(link) }))
    .default([]),
  historyParagraphs: z.array(z.string().trim()).default([]),
  pastPresidentsNote: optional(z.string()),
  pastPresidents: z.array(z.object({ name: text, year: z.coerce.string().trim().min(1) })).default([]),
});

const membershipSchema = z.object({
  intro: optional(z.string()),
  tiers: z.array(
    z.object({
      name: text,
      price: text,
      description: optional(z.string()),
      featured: z.boolean().default(false),
      paymentUrl: optional(link),
    }),
  ),
  awards: z
    .array(
      z.object({
        title: text,
        eligibility: optional(z.string()),
        description: optional(z.string()),
        deadline: optional(z.string()),
      }),
    )
    .default([]),
});

const person = {
  name: text,
  institution: optional(z.string()),
  email: optional(emails),
};

const aboutSchema = z.object({
  history: optional(z.string()),
  bylawsSummary: optional(z.string()),
  bylawsPdf: optional(link),
  executiveCommittee: z.array(z.object({ role: text, ...person })),
  sectionChairs: z.array(z.object({ section: text, ...person })).default([]),
});

// ---------------------------------------------------------------------------
// Validate
// ---------------------------------------------------------------------------

const warnings: string[] = [];

/** Collect placeholder text and "#..." links anywhere in a file as warnings. */
function findPlaceholders(file: string, value: unknown, path: (string | number)[] = []) {
  if (typeof value === 'string') {
    const where = `${file} → ${path.join(' → ')}`;
    if (PLACEHOLDER.test(value)) warnings.push(`${where}: placeholder text "${value}"`);
    else if (value.startsWith('#') && /url$/i.test(String(path.at(-1))))
      warnings.push(`${where}: placeholder link "${value}"`);
    else if (/arkansasacademyofscience\.org\/[^?#]*\.html?\b/i.test(value))
      warnings.push(`${where}: links to a page on the OLD website ("${value}"), which will disappear when the domain moves to the new site`);
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => findPlaceholders(file, v, [...path, `item ${i + 1}`]));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) findPlaceholders(file, v, [...path, k]);
  }
}

const errors: string[] = [];

function load<T extends z.ZodType>(file: string, schema: T, data: unknown): z.output<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    errors.push(
      `${file}:\n` +
        result.error.issues
          .map((issue) => {
            const where = issue.path.map((p) => (typeof p === 'number' ? `item ${p + 1}` : String(p)));
            return `  • ${where.join(' → ') || '(whole file)'}: ${issue.message}`;
          })
          .join('\n'),
    );
    return data as z.output<T>;
  }
  findPlaceholders(file, result.data);
  return result.data;
}

export const site = load('src/content/site.json', siteSchema, siteJson);
export const home = load('src/content/home.json', homeSchema, homeJson);
export const upcomingMeeting = load('src/content/upcoming-meeting.json', upcomingMeetingSchema, upcomingMeetingJson);
export const meetingsArchive = load('src/content/meetings-archive.json', meetingsArchiveSchema, meetingsArchiveJson);
export const journal = load('src/content/journal.json', journalSchema, journalJson);
export const newsletter = load('src/content/newsletter.json', newsletterSchema, newsletterJson);
export const history = load('src/content/history.json', historySchema, historyJson);
export const membership = load('src/content/membership.json', membershipSchema, membershipJson);
export const about = load('src/content/about.json', aboutSchema, aboutJson);

if (errors.length) {
  throw new Error(
    `\n\n✗ Content errors. The site was NOT published. Fix these in Pages CMS and save again:\n\n${errors.join('\n\n')}\n`,
  );
}

if (upcomingMeeting.abstracts?.open) {
  if (TURNSTILE_SITE_KEY === TURNSTILE_TEST_KEY)
    warnings.push('Abstract submission is open but the spam check uses Cloudflare\'s TEST key (src/lib/settings.ts). Set the real site key.');
  if (!upcomingMeeting.abstracts.sections.length)
    warnings.push('src/content/upcoming-meeting.json → abstracts: submission is open but no sections are listed, so authors cannot choose one.');
  if (!upcomingMeeting.abstracts.deadline)
    warnings.push('src/content/upcoming-meeting.json → abstracts: submission is open but has no deadline, so it never closes automatically.');
}

// Print each warning once per build.
const g = globalThis as { __aasContentWarned?: boolean };
if (warnings.length && !g.__aasContentWarned) {
  g.__aasContentWarned = true;
  console.warn(
    `\n⚠ Content warnings (site still builds, but these should be fixed):\n` +
      warnings.map((w) => `  • ${w}`).join('\n') +
      '\n',
  );
}
