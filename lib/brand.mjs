// Favicon and brand asset constants, shared by the Eleventy layout and any
// HTML the Worker renders itself, so every page carries the same icon tags.
//
// In the Worker:
//   import { faviconTags } from "../lib/brand.mjs";
//   ... `<head>${faviconTags()}</head>` ...

export const FAVICON_LINKS = [
  '<link rel="icon" href="/favicon.ico" sizes="32x32">',
  '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
  '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
  '<link rel="manifest" href="/site.webmanifest">',
];

// Stable public path of the image shown on the Cloudflare Access login page.
export const CLOUDFLARE_LOGIN_PATH = "/brand/cloudflare-login-400.png";
// Alternates for other login backgrounds: a light stroke (dark pages) and a dark
// stroke on a cream rounded backing (works on any background).
export const CLOUDFLARE_LOGIN_LIGHT_PATH = "/brand/cloudflare-login-400-light.png";
export const CLOUDFLARE_LOGIN_CREAM_PATH = "/brand/cloudflare-login-400-cream.png";

// The tags as one string. `indent` is put before every line after the first.
export function faviconTags(indent = "") {
  return FAVICON_LINKS.join(`\n${indent}`);
}
