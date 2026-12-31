import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { load } from "../vendor/js-yaml/js-yaml.mjs";

// Rules for "words" posts (src/words/<slug>/index.md). No npm dependencies: the
// publish script imports this in CI without an npm install, so the YAML parser
// is vendored.

// True only when the leading front matter block has `published: true`
// (case variants of true allowed), read the way Eleventy reads it: a leading
// BOM is skipped, the block ends at the first line that starts with `---`, and
// `#` starts a comment only after whitespace. Body text never counts.
const frontMatter = (markdown) =>
  String(markdown).replace(/^\uFEFF/, "").match(/^---\r?\n(?:([\s\S]*?)\r?\n)??---/)?.[1] ?? "";

export function isPublished(markdown) {
  return /^published:[ \t]+(?:true|True|TRUE)(?:[ \t]+#.*)?[ \t]*$/m.test(frontMatter(markdown));
}

// The front matter as fields, parsed by the YAML library the build uses, so a
// post this accepts is one Eleventy can read.
export function readFrontMatter(markdown) {
  const data = load(frontMatter(markdown)) ?? {};
  if (typeof data !== "object" || Array.isArray(data)) throw new Error("front matter is not a list of fields");
  return data;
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
  if (/^GIF8[79]a/.test(b.toString("latin1", 0, 6))) return "gif";
  return null;
}

// Safari writes an EXIF block into every PNG it saves, holding the colour space
// and the pixel size. True only for exactly that shape: a pointer, then those
// three numbers, with nothing before, between or after.
function onlyColourAndSize(exif) {
  if (exif.toString("hex", 0, 8) !== "4d4d002a00000008") return false;
  let at = 8;
  for (const allowed of [[0x8769], [0xa001, 0xa002, 0xa003]]) {
    if (at + 2 > exif.length) return false;
    const end = at + 2 + 12 * exif.readUInt16BE(at);
    if (end + 4 > exif.length || exif.readUInt32BE(end) !== 0) return false;
    for (let e = at + 2; e < end; e += 12) {
      const [tag, type, count] = [exif.readUInt16BE(e), exif.readUInt16BE(e + 2), exif.readUInt32BE(e + 4)];
      if (!allowed.includes(tag) || (type !== 3 && type !== 4) || count !== 1) return false;
      // the pointer leads to the block that follows it
      if (tag === 0x8769 && exif.readUInt32BE(e + 8) !== end + 4) return false;
    }
    at = end + 4;
  }
  return at === exif.length;
}

// Camera, location or editing data (EXIF, XMP, IPTC, comments), or anything
// after the end of the picture, where phones tuck a second image or a video. A
// file that does not end where it should counts too: it cannot be checked.
const HIDES = {
  webp(b) {
    if (b.length < 12 || b.readUInt32LE(4) + 8 !== b.length) return true;
    for (let i = 12; i + 8 <= b.length; i += 8 + b.readUInt32LE(i + 4) + (b.readUInt32LE(i + 4) % 2))
      if (["EXIF", "XMP "].includes(b.toString("latin1", i, i + 4))) return true;
    return false;
  },
  png(b) {
    for (let i = 8; i + 12 <= b.length; i += 12 + b.readUInt32BE(i)) {
      const type = b.toString("latin1", i + 4, i + 8);
      if (["tEXt", "zTXt", "iTXt"].includes(type)) return true;
      if (type === "eXIf" && !onlyColourAndSize(b.subarray(i + 8, i + 8 + b.readUInt32BE(i)))) return true;
      if (type === "IEND") return i + 12 !== b.length;
    }
    return true;
  },
  jpg(b) {
    // In the picture data, FF is followed by 00 or a restart marker (D0 to D7);
    // anything else after it is the next segment.
    const markerAt = (i) => b[i] === 0xff && b[i + 1] !== 0 && b[i + 1] !== 0xff && (b[i + 1] < 0xd0 || b[i + 1] > 0xd7);
    for (let i = 2; i + 2 <= b.length && b[i] === 0xff; ) {
      const marker = b[i + 1];
      if (marker === 0xff) i += 1;
      else if (marker === 0xd9) return i + 2 !== b.length;
      else if ([0xe1, 0xed, 0xfe].includes(marker) || i + 4 > b.length) return true;
      else {
        i += 2 + b.readUInt16BE(i + 2);
        if (marker === 0xda) while (i + 1 < b.length && !markerAt(i)) i += 1;
      }
    }
    return true;
  },
  gif: (b) => b.at(-1) !== 0x3b || b.includes("XMP DataXMP"),
};

const lstat = (file) => fsSync.lstatSync(file, { throwIfNoEntry: false });

// Every file in images/ goes public, not only the picture, so each must be a
// plain picture file that can be checked. Dot files are never copied.
function imagesProblems(postDir) {
  const images = path.join(postDir, "images");
  const stat = lstat(images);
  if (!stat) return [];
  if (stat.isSymbolicLink()) return ["images is a link; put the picture files in the folder itself"];
  if (!stat.isDirectory()) return ["images must be a folder"];
  const problems = [];
  const walk = (dir) => {
    for (const entry of fsSync.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const file = path.join(dir, entry.name);
      const name = path.relative(postDir, file).split(path.sep).join("/");
      if (entry.isSymbolicLink()) problems.push(`${name} is a link; add the picture file itself`);
      else if (entry.isDirectory()) walk(file);
      else {
        const bytes = entry.isFile() ? fsSync.readFileSync(file) : null;
        const type = bytes && imageType(bytes);
        if (!type) problems.push(`${name} is not a webp, png, jpg or gif file; only those can be published`);
        else if (HIDES[type](bytes))
          problems.push(`${name} carries camera or editing metadata, or extra data after the picture; upload it again through the editor, which strips it`);
      }
    }
  };
  walk(images);
  return problems;
}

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
  return [...problems, ...imagesProblems(postDir)];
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

// Everything that stops one published post, each line naming the post's file.
function postProblems(postDir, label, markdown) {
  if (lstat(path.join(postDir, "index.md")).isSymbolicLink()) return [`${label}: index.md is a link; add the post file itself`];
  let data;
  try {
    data = readFrontMatter(markdown);
  } catch (e) {
    return [`${label}: front matter is not valid YAML: ${e.reason ?? e.message}`];
  }
  const problems = publishProblems(postDir, data).map((problem) => `${label}: ${problem}`);
  try {
    // The same rule the build applies to who wrote what.
    authorship({ ...data, published: true, page: { inputPath: label } });
  } catch (e) {
    problems.push(e.message);
  }
  return problems;
}

// Mirror published posts (index.md and images/ only) from srcDir into destDir.
// Only subdirectories of destDir are ever removed, so loose files there
// (words.11tydata.js) stay. A post with a problem is held back: destDir keeps
// whatever copy it already had, and the other posts and removals still apply,
// so one bad post cannot block taking another down.
export async function publishWords(srcDir, destDir) {
  await fs.mkdir(destDir, { recursive: true });
  const published = [];
  const held = [];
  const problems = [];
  for (const slug of await subdirs(srcDir)) {
    const md = await fs.readFile(path.join(srcDir, slug, "index.md"), "utf8").catch(() => null);
    if (md === null || !isPublished(md)) continue;
    const found = postProblems(path.join(srcDir, slug), `${path.basename(srcDir)}/${slug}/index.md`, md);
    (found.length ? held : published).push(slug);
    problems.push(...found);
  }
  const removed = (await subdirs(destDir)).filter((s) => !published.includes(s) && !held.includes(s));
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
  return { published: published.sort(), removed: removed.sort(), held: held.sort(), problems };
}
