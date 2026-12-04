/**
 * Content collections.
 *
 * "pages" = extra pages created by editors in Pages CMS ("Extra Pages").
 * Each Markdown file in src/content/pages/ becomes a page on the site; its
 * file name is the web address (student-resources.md -> /student-resources).
 * The form for these files is the "pages" entry in .pages.yml.
 */
import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const blankToUndefined = (v: unknown) => {
  if (typeof v === 'string') v = v.trim();
  return v === '' || v === null ? undefined : v;
};

const pages = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/pages' }),
  schema: z.object({
    title: z
      .string({ error: 'Every page needs a title.' })
      .trim()
      .min(1, 'Every page needs a title.'),
    description: z.preprocess(blankToUndefined, z.string().optional()),
    menu: z.preprocess(
      blankToUndefined,
      z
        .enum(['none', 'header', 'footer'], {
          error: 'Menu must be "Not in a menu", "Top menu", or "Footer".',
        })
        .default('none'),
    ),
    menuLabel: z.preprocess(blankToUndefined, z.string().optional()),
    menuOrder: z.preprocess(blankToUndefined, z.coerce.number().default(100)),
    draft: z.boolean().default(false),
  }),
});

export const collections = { pages };
