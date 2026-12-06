/**
 * Helpers for editor-created pages (src/content/pages/*.md).
 */
import { getCollection, type CollectionEntry } from 'astro:content';

export type ExtraPage = CollectionEntry<'pages'>;

/** Web addresses already used by the built-in pages and site folders. */
const RESERVED = new Set([
  'index', 'about', 'meetings', 'journal', 'newsletter', 'history', 'membership',
  'uploads', 'images', '_astro', 'favicon', '404',
  'submit-abstract', 'organizers', 'api',
]);

let cache: ExtraPage[] | undefined;

/** Published extra pages (drafts excluded). Stops the build if a page's web address clashes. */
export async function getExtraPages(): Promise<ExtraPage[]> {
  if (cache) return cache;
  const all = await getCollection('pages', (page) => !page.data.draft);

  const clashes = all.filter((page) => RESERVED.has(page.id));
  if (clashes.length) {
    throw new Error(
      `\n\n✗ Content errors. The site was NOT published. Fix these in Pages CMS and save again:\n\n` +
        clashes
          .map((p) => `src/content/pages/${p.id}.md:\n  • The web address "/${p.id}" is already used by a built-in page. Rename the page file.`)
          .join('\n\n') +
        '\n',
    );
  }

  cache = all;
  return all;
}

/** Links for pages that editors chose to show in the top menu or the footer. */
export async function getMenuLinks(location: 'header' | 'footer') {
  const pages = await getExtraPages();
  return pages
    .filter((page) => page.data.menu === location)
    .sort((a, b) => a.data.menuOrder - b.data.menuOrder || a.data.title.localeCompare(b.data.title))
    .map((page) => ({ href: `/${page.id}`, label: page.data.menuLabel ?? page.data.title }));
}
