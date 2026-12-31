import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

// Rules for "words" posts (src/words/<slug>/index.md). No dependencies: the
// publish script imports this in CI without an npm install.

// True only when the leading front matter block has `published: true`
// (case variants of true allowed), read the way Eleventy reads it: a leading
// BOM is skipped, the block ends at the first `---` line (trailing spaces
// allowed), and `#` starts a comment only after whitespace. Body text never counts.
const frontMatter = (markdown) =>
  String(markdown)
    .replace(/^\uFEFF/, "")
    .match(/^---\r?\n(?:([\s\S]*?)\r?\n)??---[ \t]*(?:\r?\n|$)/)?.[1] ?? "";

export function isPublished(markdown) {
  return /^published:[ \t]+(?:true|True|TRUE)(?:[ \t]+#.*)?[ \t]*$/m.test(frontMatter(markdown));
}

// One top-level front matter value as text, "" when empty. Covers what the
// editor writes (plain, quoted and block scalars); no YAML library, because the
// publish script runs without an npm install.
export function frontMatterValue(markdown, key) {
  const lines = frontMatter(markdown).split(/\r?\n/);
  const at = lines.findIndex((l) => l === `${key}:` || l.startsWith(`${key}: `));
  if (at < 0) return "";
  const rest = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() && !/^\s/.test(line)) break;
    rest.push(line.trim());
  }
  let head = lines[at].slice(key.length + 1).trim();
  const block = /^[|>][-+0-9]*(?:[ \t]+#.*)?$/.test(head);
  if (block) head = "";
  const quoted = [head, ...rest].join(" ").trim().match(/^"((?:[^"\\]|\\.)*)"|^'((?:[^']|'')*)'/);
  if (!block && quoted) return (quoted[1] ?? quoted[2].replaceAll("''", "'")).trim();
  const plain = (block ? rest : [head, ...rest].map((l) => l.replace(/(^|\s)#.*$/, "")))
    .filter(Boolean)
    .join(" ")
    .trim();
  return !block && /^(?:null|Null|NULL|~|\[.*|\{.*)$/.test(plain) ? "" : plain;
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

// --- subtitle and picture: a post needs both, with alt text, to be published ---

const CARD_LIMIT_KB = 500;
const PICTURE_PATH = /^(?:\.\/)?images\/([^./\\][^/\\]*\.(webp|png|jpe?g))$/i;

// The real type of an image, whatever its name says.
function imageType(b) {
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (b.toString("hex", 0, 8) === "89504e470d0a1a0a") return "png";
  if (b[0] === 0xff && b[1] === 0xd8) return "jpg";
  return null;
}

// Camera, location or editing data: EXIF, XMP, IPTC or PNG text chunks.
function hasMetadata(b) {
  const type = imageType(b);
  if (type === "webp") {
    for (let i = 12; i + 8 <= b.length; i += 8 + b.readUInt32LE(i + 4) + (b.readUInt32LE(i + 4) % 2))
      if (["EXIF", "XMP "].includes(b.toString("latin1", i, i + 4))) return true;
  } else if (type === "png") {
    for (let i = 8; i + 8 <= b.length; i += 12 + b.readUInt32BE(i))
      if (["eXIf", "tEXt", "zTXt", "iTXt"].includes(b.toString("latin1", i + 4, i + 8))) return true;
  } else if (type === "jpg") {
    for (let i = 2; i + 4 <= b.length && b[i] === 0xff; ) {
      const marker = b[i + 1];
      if (marker === 0xff) i += 1;
      else if (marker === 0xe1 || marker === 0xed) return true;
      else if (marker === 0xda) break;
      else i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return false;
}

const filesUnder = (dir) =>
  !fsSync.existsSync(dir)
    ? []
    : fsSync
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => !e.name.startsWith("."))
        .flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));

// Everything that stops the post in postDir from being published.
export function publishProblems(postDir, { description, image, image_alt }) {
  const text = (v) => (v == null || typeof v === "object" ? "" : String(v).trim());
  const problems = [];
  const need = (field, what) => problems.push(`a published post needs ${what} (front matter "${field}")`);
  if (!text(description)) need("description", "a subtitle");
  if (!text(image_alt)) need("image_alt", "alt text for its picture");
  const value = text(image);
  if (!value) need("image", "a picture");
  else {
    const [, name, ext] = value.match(PICTURE_PATH) ?? [];
    const file = name && path.join(postDir, "images", name);
    if (!name) problems.push(`"image" must name a webp, png or jpg file in the post's images folder, got "${value}"`);
    else if (!fsSync.existsSync(file)) problems.push(`"image" points at images/${name}, which is not there`);
    else {
      const bytes = fsSync.readFileSync(file);
      const want = ext.toLowerCase().replace("jpeg", "jpg");
      if (imageType(bytes) !== want) problems.push(`"image" images/${name} is not a ${want} file inside`);
      if (bytes.length > CARD_LIMIT_KB * 1024)
        problems.push(`"image" images/${name} is ${Math.ceil(bytes.length / 1024)} KB; the limit is ${CARD_LIMIT_KB} KB`);
    }
  }
  // Every file in images/ goes public, not only the picture.
  for (const file of filesUnder(path.join(postDir, "images")))
    if (hasMetadata(fsSync.readFileSync(file)))
      problems.push(
        `${path.relative(postDir, file).split(path.sep).join("/")} carries camera or editing metadata; upload it again through the editor, which strips it`,
      );
  return problems;
}

// Build-time value for a published post: the picture's URL and alt text.
export function postPicture(data) {
  if (data.published !== true) return false;
  const file = String(data.page.inputPath).replace(/^\.\//, "");
  const problems = publishProblems(path.dirname(data.page.inputPath), data);
  if (problems.length) throw new Error(problems.map((p) => `${file}: ${p}`).join("\n"));
  const name = encodeURIComponent(path.basename(String(data.image).trim()));
  return {
    url: `${data.page.filePathStem.replace(/\/index$/, "")}/images/${name}`,
    alt: String(data.image_alt).trim(),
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
  const problems = [];
  for (const slug of await subdirs(srcDir)) {
    const md = await fs.readFile(path.join(srcDir, slug, "index.md"), "utf8").catch(() => null);
    if (md === null || !isPublished(md)) continue;
    published.push(slug);
    const fields = Object.fromEntries(["description", "image", "image_alt"].map((k) => [k, frontMatterValue(md, k)]));
    for (const problem of publishProblems(path.join(srcDir, slug), fields))
      problems.push(`${path.basename(srcDir)}/${slug}/index.md: ${problem}`);
  }
  // All or nothing: a half-published set would be harder to reason about.
  if (problems.length) throw new Error(`nothing was published.\n${problems.join("\n")}`);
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
