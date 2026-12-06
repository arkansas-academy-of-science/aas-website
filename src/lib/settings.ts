/**
 * Public keys for outside services used by the site.
 *
 * TURNSTILE_SITE_KEY: Cloudflare Turnstile (spam check on the abstract form).
 * Public by design. Its private partner, TURNSTILE_SECRET_KEY, is stored as a
 * secret on the Cloudflare Worker, never in this repository.
 * Widget: "AAS abstract form" in the Cloudflare dashboard (Turnstile).
 */
export const TURNSTILE_TEST_KEY = '1x00000000000000000000AA';
export const TURNSTILE_SITE_KEY: string = '0x4AAAAAAGi8L92vtcdMTQ4G';
