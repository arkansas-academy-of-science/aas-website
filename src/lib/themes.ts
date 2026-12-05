/**
 * Ready-made colour palettes. Editors choose one in Pages CMS
 * (Site Settings → Colour Theme); the site applies it everywhere.
 *
 * Each palette was checked for readable contrast (WCAG AA, 4.5:1):
 *   - white text on `brand` and on `brandDark` (buttons)
 *   - `brand` text on `page` and on white (links, headings, labels)
 *   - `brandLight` text on the dark hero background (small labels)
 * To add a palette: add it here, run `npm run check:themes`, then add the
 * same value to the "theme" options in .pages.yml.
 */
export const themes = {
  'academy-red': {
    label: 'Academy red (original)',
    brand: '#9D2235',
    brandDark: '#821B2B',
    brandLight: '#FFE4E6',
    page: '#F8FAFC',
  },
  navy: {
    label: 'Navy blue',
    brand: '#1E3A8A',
    brandDark: '#172554',
    brandLight: '#DBEAFE',
    page: '#F8FAFC',
  },
  'forest-green': {
    label: 'Forest green',
    brand: '#166534',
    brandDark: '#14532D',
    brandLight: '#DCFCE7',
    page: '#F7FAF8',
  },
  teal: {
    label: 'Deep teal',
    brand: '#115E59',
    brandDark: '#134E4A',
    brandLight: '#CCFBF1',
    page: '#F7FAFA',
  },
  plum: {
    label: 'Plum',
    brand: '#6B21A8',
    brandDark: '#581C87',
    brandLight: '#F3E8FF',
    page: '#FAF8FC',
  },
  bronze: {
    label: 'Bronze',
    brand: '#7A4F01',
    brandDark: '#5C3B00',
    brandLight: '#FEF3C7',
    page: '#FAF9F6',
  },
} as const;

export type ThemeName = keyof typeof themes;
export const themeNames = Object.keys(themes) as [ThemeName, ...ThemeName[]];
export const defaultTheme: ThemeName = 'academy-red';

/** CSS that sets the site's colour variables for the chosen palette. */
export function themeCss(name: ThemeName = defaultTheme): string {
  const t = themes[name] ?? themes[defaultTheme];
  return `:root{--color-brand:${t.brand};--color-brand-dark:${t.brandDark};--color-brand-light:${t.brandLight};--color-page:${t.page}}`;
}
