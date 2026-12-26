import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { FAVICON_LINKS, faviconTags, CLOUDFLARE_LOGIN_PATH, CLOUDFLARE_LOGIN_LIGHT_PATH, CLOUDFLARE_LOGIN_CREAM_PATH } from "../lib/brand.mjs";

const src = (p) => fs.readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const exists = (p) => fs.existsSync(new URL(`../src/${p}`, import.meta.url));
const hrefOf = (tag) => tag.match(/href="([^"]+)"/)[1];

test("the favicon set names ico, svg, apple touch icon and the manifest", () => {
  const tags = faviconTags();
  assert.match(tags, /<link rel="icon" href="\/favicon\.ico" sizes="any">/);
  assert.match(tags, /<link rel="icon" href="\/favicon\.svg" type="image\/svg\+xml">/);
  assert.match(tags, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png">/);
  assert.match(tags, /<link rel="manifest" href="\/site\.webmanifest">/);
});

test("faviconTags joins FAVICON_LINKS one per line", () => {
  assert.equal(faviconTags(), FAVICON_LINKS.join("\n"));
  assert.equal(faviconTags("    "), FAVICON_LINKS.join("\n    "));
});

test("every linked icon file exists in src", () => {
  for (const tag of FAVICON_LINKS) assert.ok(exists(hrefOf(tag).slice(1)), tag);
});

test("the manifest parses and its icons exist", () => {
  const manifest = JSON.parse(src("site.webmanifest"));
  assert.ok(manifest.name);
  assert.ok(manifest.icons.length > 0);
  for (const icon of manifest.icons) {
    assert.ok(exists(icon.src.slice(1)), icon.src);
    const buf = fs.readFileSync(new URL(`../src${icon.src}`, import.meta.url));
    assert.equal(`${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`, icon.sizes, icon.src);
  }
});

test("the Cloudflare login image is at a stable path and exists", () => {
  assert.equal(CLOUDFLARE_LOGIN_PATH, "/brand/cloudflare-login-400.png");
  assert.ok(exists(CLOUDFLARE_LOGIN_PATH.slice(1)));
});

test("the login image alternates exist at stable paths and are 400x300 PNGs", () => {
  assert.equal(CLOUDFLARE_LOGIN_LIGHT_PATH, "/brand/cloudflare-login-400-light.png");
  assert.equal(CLOUDFLARE_LOGIN_CREAM_PATH, "/brand/cloudflare-login-400-cream.png");
  for (const p of [CLOUDFLARE_LOGIN_PATH, CLOUDFLARE_LOGIN_LIGHT_PATH, CLOUDFLARE_LOGIN_CREAM_PATH]) {
    const buf = fs.readFileSync(new URL(`../src${p}`, import.meta.url));
    assert.equal(buf.subarray(1, 4).toString(), "PNG", p);
    assert.equal(buf.readUInt32BE(16), 400, p);
    assert.equal(buf.readUInt32BE(20), 300, p);
  }
});

test("brand assets get a cache policy that revalidates and is never immutable", () => {
  const headers = src("_headers");
  const block = headers.split(/\n(?=\S)/).find((b) => b.startsWith("/brand/*"));
  assert.ok(block, "missing /brand/* block");
  assert.match(block, /Cache-Control: public, max-age=\d+/);
  assert.doesNotMatch(block, /immutable/);
});

test("the base layout uses the shared favicon tags and no hand written icon link", () => {
  const base = src("_includes/base.njk");
  assert.match(base, /\{%\s*faviconTags\s*%\}/);
  assert.doesNotMatch(base, /rel="icon"/);
});

test("the title bar shows the logo", () => {
  assert.match(src("_includes/titlebar.njk"), /include "logo\.njk"/);
  assert.match(src("_includes/logo.njk"), /currentColor/);
});
