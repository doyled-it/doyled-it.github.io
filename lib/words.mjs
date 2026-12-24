import fs from "node:fs/promises";
import path from "node:path";

// Rules for "words" posts (src/words/<slug>/index.md). No dependencies: the
// publish script imports this in CI without an npm install.

// True only when the leading front matter block has `published: true`
// (case variants of true allowed), read the way Eleventy reads it: a leading
// BOM is skipped, the block ends at the first `---` line (trailing spaces
// allowed), and `#` starts a comment only after whitespace. Body text never counts.
export function isPublished(markdown) {
  const m = String(markdown)
    .replace(/^\uFEFF/, "")
    .match(/^---\r?\n(?:([\s\S]*?)\r?\n)??---[ \t]*(?:\r?\n|$)/);
  return !!m && /^published:[ \t]+(?:true|True|TRUE)(?:[ \t]+#.*)?[ \t]*$/m.test(m[1] ?? "");
}

// Drafts get no page; published posts live at /words/<folder>/. Built from
// filePathStem, not fileSlug: fileSlug drops any "YYYY-MM-DD-" inside the folder
// name, which would put the page at a different URL than its images.
export function wordsPermalink(data) {
  return data.published === true ? `${data.page.filePathStem.replace(/\/index$/, "")}/` : false;
}

// Published posts only, newest first.
export function publishedPosts(items) {
  return items.filter((i) => i.data.published === true).sort((a, b) => b.date - a.date);
}

// Who wrote what, from front matter (`intro`, `body_by`, `ai_model`). The intro
// is always the owner's words. `body_by: ai` (the default) marks the body as
// AI-drafted and needs an intro; `body_by: owner` is a post Michael wrote whole.
// Only published posts are checked, so drafts can be saved half done. Throwing
// fails the build, so an unlabelled AI post cannot ship.
const BODY_BY = ["ai", "owner"];
export function authorship(data) {
  const bodyBy = data.body_by ?? "ai";
  const intro = typeof data.intro === "string" ? data.intro.trim() : "";
  const file = String(data.page?.inputPath ?? "post").replace(/^\.\//, "");
  if (data.published === true) {
    if (!BODY_BY.includes(bodyBy)) throw new Error(`${file}: body_by must be "ai" or "owner", got ${JSON.stringify(bodyBy)}`);
    if (bodyBy === "ai" && !intro) throw new Error(`${file}: a published post with an AI-drafted body needs an intro (front matter "intro")`);
  }
  const ai = bodyBy !== "owner";
  const model = ai && typeof data.ai_model === "string" ? data.ai_model.trim() : "";
  return {
    bodyBy,
    model,
    hasIntro: intro !== "",
    term: ai ? "ai-drafted-body" : "owner-written",
    summary: ai ? `Intro by Michael, body drafted by AI${model ? ` (${model})` : ""}` : "Written by Michael",
  };
}

const subdirs = async (dir) =>
  (await fs.readdir(dir, { withFileTypes: true }))
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name);

// Mirror published posts (index.md and images/ only) from srcDir into destDir. Only subdirectories
// of destDir are ever removed, so loose files there (words.11tydata.js) stay.
export async function publishWords(srcDir, destDir) {
  await fs.mkdir(destDir, { recursive: true });
  const published = [];
  for (const slug of await subdirs(srcDir)) {
    const md = await fs.readFile(path.join(srcDir, slug, "index.md"), "utf8").catch(() => null);
    if (md !== null && isPublished(md)) published.push(slug);
  }
  const removed = (await subdirs(destDir)).filter((s) => !published.includes(s));
  for (const slug of removed) await fs.rm(path.join(destDir, slug), { recursive: true, force: true });
  for (const slug of published) {
    const to = path.join(destDir, slug);
    await fs.rm(to, { recursive: true, force: true });
    const from = path.join(srcDir, slug);
    await fs.mkdir(to, { recursive: true });
    await fs.copyFile(path.join(from, "index.md"), path.join(to, "index.md"));
    // A post is one markdown file plus one image folder; nothing else ships.
    await fs.cp(path.join(from, "images"), path.join(to, "images"), {
      recursive: true,
      filter: (f) => !path.basename(f).startsWith("."),
    }).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
  }
  return { published: published.sort(), removed: removed.sort() };
}
