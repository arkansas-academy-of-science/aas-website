# Arkansas Academy of Science Website

Modern static site built with **Astro** and **Tailwind CSS**, managed visually with **Pages CMS** (`pagescms.org`), and ready for free hosting on **Cloudflare Pages** or **Netlify**.

## Quick Setup

1. Initialize an Astro project and add Tailwind CSS:
   ```bash
   npm create astro@latest arkansas-academy-of-science -- --template minimal --no-install
   cd arkansas-academy-of-science
   npm install
   npx astro add tailwind
   ```
2. Copy all files from this archive into the project root (overwriting `src/pages/index.astro` and `src/styles/global.css`).
3. Run locally:
   ```bash
   npm run dev
   ```
4. Push to GitHub/GitLab, deploy on Cloudflare Pages (`npm run build` -> `dist`), and connect the repository at [pagescms.org](https://pagescms.org).

## Automatic checks

Every change, including edits saved in Pages CMS, is checked in two places:

- **Cloudflare build.** `src/lib/content.ts` validates every file in `src/content/`. A missing required field, a malformed email or link, or a link to an uploaded file that doesn't exist stops the build. Cloudflare then keeps the previous version of the site online. Placeholder text (for example "Dr. Section Chair Name") prints a warning but doesn't block publishing.
- **GitHub Actions** (`.github/workflows/check-site.yml`). Runs `astro check`, the build, and a link check on every push. Every Monday it also checks links to outside sites (ScholarWorks and others). A red ✗ next to a commit means something failed. Open the run to see which file and field.

To run the same checks locally: `npm run check:all`.

When you add or rename a field in `.pages.yml`, make the same change in `src/lib/content.ts`.

## Abstract submission (form on this site)

- **Form:** `/submit-abstract` (`src/pages/submit-abstract.astro`). Organizers control it in Pages CMS → *Upcoming Annual Meeting → Abstract Submission*: open/closed, deadline (closes at 11:59 pm Central), word limit, sections, award categories, instructions.
- **Organizer page:** `/organizers` lists submissions and downloads a spreadsheet (CSV). It is protected by the `ORGANIZER_PASSWORD` secret (any user name works). Change the password in Cloudflare → Workers & Pages → aas-website → Settings → Variables and Secrets.
- **Server code:** `worker/index.ts` (Cloudflare Worker). Submissions are stored in the D1 database `aas-website-db` (binding `DB` in `wrangler.jsonc`). "Remove" hides a submission; it is not erased and its reference number is never reused.
- **Spam check:** Cloudflare Turnstile. The public site key is in `src/lib/settings.ts`; the secret is the `TURNSTILE_SECRET_KEY` Worker secret. When the domain moves, make sure the new hostname is listed on the Turnstile widget.
- **Test locally:** create `.dev.vars` with `ORGANIZER_PASSWORD=...`, run `npm run build`, then `npx wrangler dev --local`. The spam check is skipped on localhost only.

## Security

- **Browser security rules:** `astro.config.mjs` (`security.csp`) makes Astro add a Content-Security-Policy to every page that lists the exact scripts and styles allowed. `public/_headers` adds the other standard headers (no framing by other sites, HTTPS only, no MIME sniffing). The Worker sends the same headers on the pages it builds. If a new page needs an outside script, add its address to `scriptDirective.resources`.
- **Organizer password:** 5 wrong passwords from the same visitor lock them out for 15 minutes. Visitor addresses are stored only as one-way fingerprints and cleared after a day.
- **Dependency updates:** `.github/dependabot.yml` opens a monthly pull request when updates are available. Merge it once the "Check site" run on it is green. Turn on *Dependabot alerts* and *Dependabot security updates* in the repository's Settings → Advanced Security.
- **Accounts:** require two-factor sign-in for the GitHub organization and every Cloudflare user; keep at least two admins on each.
