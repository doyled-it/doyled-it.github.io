import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { webp } from "./fixtures/images.mjs";

// Builds a copy of the real site around made-up posts.
const root = fileURLToPath(new URL("..", import.meta.url));
const run = promisify(execFile);
const exists = (p) => fs.access(p).then(() => true, () => false);

async function withSite(posts, fn) {
  const site = await fs.mkdtemp(path.join(os.tmpdir(), "words-site-"));
  try {
    for (const f of [".eleventy.js", "package.json", "CNAME", "lib", "scripts", "vendor", "src"])
      await fs.cp(path.join(root, f), path.join(site, f), { recursive: true });
    await fs.symlink(path.join(root, "node_modules"), path.join(site, "node_modules"));
    const words = path.join(site, "src/words");
    for (const e of await fs.readdir(words, { withFileTypes: true }))
      if (e.isDirectory()) await fs.rm(path.join(words, e.name), { recursive: true });
    for (const [slug, fields] of Object.entries(posts)) {
      const all = { title: slug, date: "2026-01-01", body_by: "owner", description: `About ${slug}.`, image: "images/card.webp", image_alt: `Picture of ${slug}.`, ...fields };
      const front = Object.entries(all).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`).join("\n");
      await fs.mkdir(path.join(words, slug, "images"), { recursive: true });
      await fs.writeFile(path.join(words, slug, "index.md"), `---\n${front}\n---\nbody`);
      await fs.writeFile(path.join(words, slug, "images/card.webp"), webp());
    }
    const build = () => run(process.execPath, ["node_modules/@11ty/eleventy/cmd.cjs"], { cwd: site });
    await fn(build, (p) => path.join(site, "_site", p));
  } finally {
    await fs.rm(site, { recursive: true, force: true });
  }
}

test("the list shows each post's picture, subtitle and one link, and the post has a link preview image", () =>
  withSite(
    {
      older: { published: true, date: "2026-01-01" },
      newer: { published: true, date: "2026-02-01" },
      newest: { published: true, date: "2026-03-01", title: '"Fish & <chips>"' },
      secret: { published: false },
    },
    async (build, out) => {
      await build();
      const list = await fs.readFile(out("words/index.html"), "utf8");
      const items = [...list.matchAll(/<li class="mini">([\s\S]*?)<\/li>/g)].map((m) => m[1]);
      assert.equal(items.length, 3);
      assert.match(list, /<ul class="deck deck--odd">/);
      for (const item of items) assert.equal(item.match(/<a /g).length, 1);
      assert.match(items[0], /Fish &amp; &lt;chips&gt;/);
      assert.match(items[1], /<img [^>]*src="\/words\/newer\/images\/card\.webp"[^>]*alt="Picture of newer\."/);
      assert.match(items[1], /<a href="\/words\/newer\/">newer<\/a>/);
      assert.match(items[1], /About newer\./);
      assert.match(items[1], /Written by Michael/);
      assert.match(items[1], /February 1, 2026/);
      assert.doesNotMatch(items[1], /loading="lazy"/);
      assert.match(items[2], /loading="lazy"/);
      assert.doesNotMatch(list, /secret/);
      assert.equal(await exists(out("words/secret")), false);

      const post = await fs.readFile(out("words/newer/index.html"), "utf8");
      assert.match(post, /<meta property="og:image" content="https:\/\/[^"]+\/words\/newer\/images\/card\.webp">/);
      assert.match(post, /<meta property="og:image:alt" content="Picture of newer\.">/);
      assert.match(post, /<meta name="twitter:card" content="summary_large_image">/);
      const home = await fs.readFile(out("index.html"), "utf8");
      assert.doesNotMatch(home, /og:image/);
      assert.match(home, /<meta name="twitter:card" content="summary">/);
    },
  ));

test("the build fails for a published post without a picture, naming the post and the field", () =>
  withSite({ bare: { published: true, image: null } }, async (build) => {
    await assert.rejects(build(), (e) => /bare\/index\.md: a published post needs a picture \(front matter "image"\)/.test(e.stderr + e.stdout));
  }));
