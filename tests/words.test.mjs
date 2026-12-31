import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isPublished, wordsPermalink, publishedPosts, publishWords, authorship, readFrontMatter, postPicture } from "../lib/words.mjs";
import { webp, png, jpeg, progressiveJpeg, gif, chunk, segment } from "./fixtures/images.mjs";

test("the sample posts can be copied into src/words and published", async () => {
  const samples = new URL("./fixtures/words-sample/", import.meta.url).pathname;
  const out = await fs.mkdtemp(path.join(os.tmpdir(), "words-sample-"));
  const { published } = await publishWords(samples, out);
  assert.deepEqual(published.sort(), ["ai-sample", "owner-sample"]);
  await fs.rm(out, { recursive: true, force: true });
});

const fm = (line) => `---\ntitle: a\n${line}\n---\nbody`;

test("isPublished accepts true in any of the three spellings", () => {
  for (const v of ["true", "True", "TRUE"]) assert.equal(isPublished(fm(`published: ${v}`)), true);
});

test("isPublished rejects false, missing, quoted, and no front matter", () => {
  assert.equal(isPublished(fm("published: false")), false);
  assert.equal(isPublished(fm("draft: yes")), false);
  assert.equal(isPublished(fm('published: "true"')), false);
  assert.equal(isPublished(fm("published: 'true'")), false);
  assert.equal(isPublished("just a body\npublished: true"), false);
});

test("isPublished agrees with YAML on spacing and comments", () => {
  assert.equal(isPublished(fm("published:true")), false);
  assert.equal(isPublished("---\ntitle: a\npublished:\ntrue\n---\nbody"), false);
  assert.equal(isPublished(fm("published: true # note")), true);
  assert.equal(isPublished(fm("published: true   ")), true);
  // YAML reads `true#x` as the string "true#x", so this is a draft.
  assert.equal(isPublished(fm("published: true#x")), false);
});

test("isPublished ignores body text", () => {
  assert.equal(isPublished("---\npublished: false\n---\npublished: true"), false);
  // A closing line with trailing spaces still ends the front matter.
  assert.equal(isPublished("---\npublished: false\n--- \nbody\npublished: true\n---\n"), false);
  // So does a closing line right after the opening one.
  assert.equal(isPublished("---\n---\nbody\npublished: true\n---\n"), false);
});

test("isPublished handles CRLF and a leading BOM", () => {
  assert.equal(isPublished("---\r\ntitle: a\r\npublished: true\r\n---\r\nbody"), true);
  assert.equal(isPublished("\uFEFF---\ntitle: a\npublished: true\n---\nbody"), true);
});

test("wordsPermalink gives a URL only for published posts", () => {
  const page = { filePathStem: "/words/hello-world/index" };
  assert.equal(wordsPermalink({ published: true, page }), "/words/hello-world/");
  assert.equal(wordsPermalink({ published: false, page }), false);
  assert.equal(wordsPermalink({ page }), false);
});

test("wordsPermalink keeps a date inside the folder name, matching where images are copied", () => {
  const page = { filePathStem: "/words/trip-2026-05-01-recap/index" };
  assert.equal(wordsPermalink({ published: true, page }), "/words/trip-2026-05-01-recap/");
});

test("publishedPosts filters and sorts newest first", () => {
  const p = (name, date, published) => ({ name, date: new Date(date), data: { published } });
  const out = publishedPosts([
    p("old", "2026-01-01", true),
    p("draft", "2026-03-01", false),
    p("none", "2026-03-02", undefined),
    p("new", "2026-02-01", true),
  ]);
  assert.deepEqual(out.map((x) => x.name), ["new", "old"]);
});

// A post as the editor writes it. A field set to null is left out.
const post = (published, fields = {}) => {
  const all = { title: "a", published, description: "What it is about.", image: "images/card.webp", image_alt: "A picture.", intro: "Mine.", ...fields };
  const lines = Object.entries(all).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`);
  return `---\n${lines.join("\n")}\n---\nbody`;
};
const exists = (p) => fs.access(p).then(() => true, () => false);

async function withDirs(fn) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "words-"));
  const src = path.join(root, "src");
  const dest = path.join(root, "dest");
  await fs.mkdir(src);
  await fs.mkdir(dest);
  try {
    await fn(src, dest);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};

// A post folder with its card picture.
const writePost = async (root, slug, published, fields) => {
  await write(path.join(root, slug, "index.md"), post(published, fields));
  await write(path.join(root, slug, "images/card.webp"), webp());
};

test("publishWords copies published folders with images and skips drafts", () =>
  withDirs(async (src, dest) => {
    await writePost(src, "hi", "true");
    await write(path.join(src, "hi/images/a.png"), png());
    await write(path.join(src, "hi/.DS_Store"), "x");
    await writePost(src, "wip", "false");
    const out = await publishWords(src, dest);
    assert.deepEqual(out, { published: ["hi"], removed: [], held: [], problems: [] });
    assert.equal(await fs.readFile(path.join(dest, "hi/index.md"), "utf8"), post("true"));
    assert.deepEqual(await fs.readFile(path.join(dest, "hi/images/a.png")), png());
    assert.equal(await exists(path.join(dest, "hi/.DS_Store")), false);
    assert.equal(await exists(path.join(dest, "wip")), false);
  }));

test("publishWords removes folders that became drafts or lost their source", () =>
  withDirs(async (src, dest) => {
    await write(path.join(src, "now-draft/index.md"), post("false"));
    await write(path.join(dest, "now-draft/index.md"), post("true"));
    await write(path.join(dest, "gone/index.md"), post("true"));
    const out = await publishWords(src, dest);
    assert.deepEqual(out, { published: [], removed: ["gone", "now-draft"], held: [], problems: [] });
    assert.equal(await exists(path.join(dest, "gone")), false);
    assert.equal(await exists(path.join(dest, "now-draft")), false);
  }));

test("publishWords drops images deleted from the source", () =>
  withDirs(async (src, dest) => {
    await writePost(src, "hi", "true");
    await write(path.join(src, "hi/images/a.png"), png());
    await publishWords(src, dest);
    await fs.rm(path.join(src, "hi/images/a.png"));
    await publishWords(src, dest);
    assert.equal(await exists(path.join(dest, "hi/images/a.png")), false);
  }));

test("publishWords ignores dot dirs and folders without index.md, and keeps dest files", () =>
  withDirs(async (src, dest) => {
    await write(path.join(src, ".DS_Store/index.md"), post("true"));
    await write(path.join(src, "notes/todo.txt"), "x");
    await write(path.join(dest, "words.11tydata.js"), "keep");
    for (let i = 0; i < 2; i++) {
      const out = await publishWords(src, dest);
      assert.deepEqual(out, { published: [], removed: [], held: [], problems: [] });
    }
    assert.equal(await fs.readFile(path.join(dest, "words.11tydata.js"), "utf8"), "keep");
    assert.equal(await exists(path.join(dest, ".DS_Store")), false);
    assert.equal(await exists(path.join(dest, "notes")), false);
  }));

test("publishWords copies only index.md and images, nested folders included", () =>
  withDirs(async (src, dest) => {
    await writePost(src, "hi", "true");
    await write(path.join(src, "hi/notes.md"), "stray");
    await write(path.join(src, "hi/x.11tydata.js"), "stray");
    await write(path.join(src, "hi/images/a.png"), png());
    await write(path.join(src, "hi/images/deep/b.png"), png(["IDAT", "2"]));
    await write(path.join(src, "hi/images/.hidden"), "x");
    await publishWords(src, dest);
    assert.equal(await exists(path.join(dest, "hi/notes.md")), false);
    assert.equal(await exists(path.join(dest, "hi/x.11tydata.js")), false);
    assert.equal(await fs.readFile(path.join(dest, "hi/index.md"), "utf8"), post("true"));
    assert.deepEqual(await fs.readFile(path.join(dest, "hi/images/a.png")), png());
    assert.deepEqual(await fs.readFile(path.join(dest, "hi/images/deep/b.png")), png(["IDAT", "2"]));
    assert.equal(await exists(path.join(dest, "hi/images/.hidden")), false);
  }));

// --- authorship labels ---

const aPage = { inputPath: "./src/words/hi/index.md" };

test("authorship defaults to an AI-drafted body with the owner's intro", () => {
  const a = authorship({ published: true, intro: "  I wrote this.  ", page: aPage });
  assert.deepEqual(a, { bodyBy: "ai", model: "", hasIntro: true, term: "ai-drafted-body", summary: "Intro by Michael, body drafted by AI" });
});

test("authorship carries the optional model name, trimmed", () => {
  const a = authorship({ published: true, intro: "hi", body_by: "ai", ai_model: "  Claude ", page: aPage });
  assert.equal(a.model, "Claude");
  assert.equal(a.summary, "Intro by Michael, body drafted by AI (Claude)");
});

test("authorship for an owner-written body needs no intro and says so", () => {
  const a = authorship({ published: true, body_by: "owner", page: aPage });
  assert.deepEqual(a, { bodyBy: "owner", model: "", hasIntro: false, term: "owner-written", summary: "Written by Michael" });
});

test("authorship refuses to publish an AI body without an intro", () => {
  for (const intro of [undefined, "", "   \n"]) {
    assert.throws(() => authorship({ published: true, intro, page: aPage }), /src\/words\/hi\/index\.md.*intro/s);
  }
});

test("authorship refuses an unknown body_by when published", () => {
  assert.throws(() => authorship({ published: true, intro: "x", body_by: "robot", page: aPage }), /body_by/);
});

test("authorship never throws for a draft", () => {
  assert.doesNotThrow(() => authorship({ published: false, page: aPage }));
  assert.doesNotThrow(() => authorship({ page: aPage, body_by: "robot" }));
});

test("authorship ignores a model name on an owner-written body", () => {
  assert.equal(authorship({ published: true, body_by: "owner", ai_model: "Claude", page: aPage }).model, "");
});

// --- subtitle and picture: needed to publish ---

test("readFrontMatter reads the block the way the build does", () => {
  assert.equal(readFrontMatter("---\ndescription: plain # note\n---\nbody").description, "plain");
  assert.equal(readFrontMatter("---\r\ndescription: >-\r\n  folded\r\n  text\r\n---\r\nbody").description, "folded text");
  assert.equal(readFrontMatter('\uFEFF---\n"description": quoted key\n---\n').description, "quoted key");
  assert.deepEqual(readFrontMatter("---\n---\nbody"), {});
  assert.deepEqual(readFrontMatter("no front matter"), {});
  // the build ends the block at the first line that starts with ---
  assert.deepEqual(readFrontMatter("---\ntitle: a\n---- \ndescription: in the body\n---\n"), { title: "a" });
  for (const bad of ["image_alt: two: parts", "description: 'open", 'description: "a" b', "description: @x", "title: a\ntitle: b", "- a list"])
    assert.throws(() => readFrontMatter(`---\n${bad}\n---\n`), Error, bad);
});

test("the bundled YAML parser is the one Eleventy reads front matter with", async () => {
  const bundled = await fs.readFile(new URL("../vendor/js-yaml/js-yaml.mjs", import.meta.url));
  const installed = await fs.readFile(new URL("../node_modules/js-yaml/dist/js-yaml.mjs", import.meta.url));
  assert.ok(bundled.equals(installed), "copy node_modules/js-yaml/dist/js-yaml.mjs to vendor/js-yaml/");
});

// Publishes and checks that hi was held back with a matching message.
async function refuses(src, dest, pattern) {
  const out = await publishWords(src, dest);
  assert.deepEqual(out.held, ["hi"], out.problems.join("\n"));
  assert.match(out.problems.join("\n"), pattern);
}

test("publishWords refuses a published post missing a subtitle, picture or alt text, naming post and field", () =>
  withDirs(async (src, dest) => {
    for (const [field, value] of [["description", null], ["description", "''"], ["image", null], ["image", "''"], ["image_alt", null], ["image_alt", "'  '"]]) {
      await writePost(src, "hi", "true", { [field]: value });
      await refuses(src, dest, new RegExp(`hi/index\\.md: .*"${field}"`));
    }
  }));

test("publishWords holds back each bad post, names every problem and applies the rest", () =>
  withDirs(async (src, dest) => {
    await writePost(src, "good", "true");
    await writePost(src, "bad", "true", { description: null });
    await writePost(src, "worse", "true", { image: null });
    await writePost(src, "taken-down", "false");
    await write(path.join(dest, "taken-down/index.md"), "old");
    await write(path.join(dest, "gone/index.md"), "old");
    await write(path.join(dest, "bad/index.md"), "last good copy");
    const out = await publishWords(src, dest);
    assert.deepEqual(out.published, ["good"]);
    assert.deepEqual(out.held, ["bad", "worse"]);
    assert.deepEqual(out.removed, ["gone", "taken-down"]);
    assert.match(out.problems.join("\n"), /src\/bad\/index\.md: .*description.*\n.*src\/worse\/index\.md: .*image/);
    assert.equal(await fs.readFile(path.join(dest, "bad/index.md"), "utf8"), "last good copy");
    assert.equal(await exists(path.join(dest, "worse")), false);
    assert.equal(await exists(path.join(dest, "good/index.md")), true);
  }));

test("publishWords holds back an AI-drafted post with no intro, and an unknown body_by", () =>
  withDirs(async (src, dest) => {
    for (const fields of [{ intro: null }, { intro: "''" }, { intro: "'  '", body_by: "ai" }]) {
      await writePost(src, "hi", "true", fields);
      await refuses(src, dest, /hi\/index\.md: .*needs an intro/);
    }
    await writePost(src, "hi", "true", { body_by: "robot" });
    await refuses(src, dest, /hi\/index\.md: body_by/);
    assert.deepEqual(await fs.readdir(dest), []);
    await writePost(src, "hi", "true", { intro: null, body_by: "owner" });
    assert.deepEqual((await publishWords(src, dest)).published, ["hi"]);
  }));

test("publishWords holds back front matter the build could not read", () =>
  withDirs(async (src, dest) => {
    for (const fields of [{ image_alt: "Two labels: yellow and lilac" }, { title: "a: b" }, { description: "'open" }]) {
      await writePost(src, "hi", "true", fields);
      await refuses(src, dest, /hi\/index\.md: front matter is not valid YAML/);
    }
    // a date is not a subtitle: the build would refuse it too
    await writePost(src, "hi", "true", { description: "2026-12-24" });
    await refuses(src, dest, /hi\/index\.md: .*"description"/);
    assert.deepEqual(await fs.readdir(dest), []);
  }));

test("publish-words.mjs applies what it can and exits 2 when a post is held back", () =>
  withDirs(async (src, dest) => {
    const script = fileURLToPath(new URL("../scripts/publish-words.mjs", import.meta.url));
    await writePost(src, "good", "true");
    execFileSync("node", [script, src, dest]);
    await writePost(src, "bad", "true", { image_alt: null });
    await fs.rm(path.join(src, "good"), { recursive: true });
    const run = spawnSync("node", [script, src, dest], { encoding: "utf8" });
    assert.equal(run.status, 2, run.stderr);
    assert.match(run.stderr, /bad\/index\.md: .*"image_alt"/);
    assert.equal(await exists(path.join(dest, "good")), false);
  }));

test("publishWords lets a draft lack everything, and never copies a draft's picture", () =>
  withDirs(async (src, dest) => {
    await writePost(src, "bare", "false", { description: null, image: null, image_alt: null });
    await writePost(src, "ready", "false");
    await write(path.join(src, "rough/index.md"), post("false", { image: "images/nope.webp" }));
    assert.deepEqual(await publishWords(src, dest), { published: [], removed: [], held: [], problems: [] });
    assert.deepEqual(await fs.readdir(dest), []);
  }));

test("publishWords accepts a clean webp, png or jpg picture", () =>
  withDirs(async (src, dest) => {
    for (const [name, bytes] of [["a.webp", webp()], ["b.png", png()], ["c.JPG", jpeg()], ["d.jpeg", jpeg()]]) {
      const slug = name[0];
      await write(path.join(src, slug, "index.md"), post("true", { image: `images/${name}` }));
      await write(path.join(src, slug, "images", name), bytes);
    }
    await write(path.join(src, "e/index.md"), post("true", { image: "./images/card.webp" }));
    await write(path.join(src, "e/images/card.webp"), webp());
    assert.deepEqual((await publishWords(src, dest)).published, ["a", "b", "c", "d", "e"]);
  }));

test("publishWords refuses a picture path that is not a picture in the post's images folder", () =>
  withDirs(async (src, dest) => {
    await write(path.join(src, "other/images/card.webp"), webp());
    await write(path.join(src, "hi/images/card.svg"), "<svg/>");
    await write(path.join(src, "hi/images/.card.webp"), webp());
    await write(path.join(src, "hi/images/deep/card.webp"), webp());
    for (const image of ["../other/images/card.webp", "images/../../other/images/card.webp", "/media/card.webp", "https://example.com/card.webp", "card.webp", "images/card.svg", "images/.card.webp", "images/deep/card.webp"]) {
      await write(path.join(src, "hi/index.md"), post("true", { image }));
      await refuses(src, dest, /hi\/index\.md: .*"image"/);
    }
  }));

test("publishWords refuses a picture that is missing, mislabelled or too large", () =>
  withDirs(async (src, dest) => {
    await write(path.join(src, "hi/index.md"), post("true"));
    await refuses(src, dest, /hi\/index\.md: .*images\/card\.webp.*not there/);
    await write(path.join(src, "hi/images/card.webp"), png());
    await refuses(src, dest, /hi\/index\.md: .*not a webp/);
    await write(path.join(src, "hi/images/card.webp"), webp(chunk("VP8 ", Buffer.alloc(600 * 1024))));
    await refuses(src, dest, /hi\/index\.md: .*limit is 500 KB/);
  }));

test("publishWords refuses any image in a published post that still carries metadata", () =>
  withDirs(async (src, dest) => {
    const dirty = {
      "a.webp": webp(chunk("EXIF", Buffer.from("gps"))),
      "b.webp": webp(chunk("XMP ", Buffer.from("<x/>"))),
      "c.jpg": jpeg(segment(0xe1, "Exif\0\0gps")),
      "d.jpg": jpeg(segment(0xed, "Photoshop 3.0")),
      "e.png": png(["eXIf", "gps"]),
      "f.png": png(["iTXt", "XML:com.adobe.xmp"]),
      "deep/g.jpg": jpeg(segment(0xe1, "Exif\0\0gps")),
    };
    for (const [name, bytes] of Object.entries(dirty)) {
      await writePost(src, "hi", "true");
      await write(path.join(src, "hi/images", name), bytes);
      await refuses(src, dest, new RegExp(`hi/index\\.md: .*images/${name}.*metadata`));
      await fs.rm(path.join(src, "hi"), { recursive: true });
    }
  }));

test("publishWords refuses files in images/ that it cannot check for metadata", () =>
  withDirs(async (src, dest) => {
    const unknown = {
      "a.heic": Buffer.from("\0\0\0\x18ftypheic"),
      "b.tif": Buffer.from("II*\0"),
      "c.mov": Buffer.from("\0\0\0\x14ftypqt  "),
      "d.svg": Buffer.from("<svg/>"),
      "e.png": Buffer.from("not a png"),
    };
    for (const [name, bytes] of Object.entries(unknown)) {
      await writePost(src, "hi", "true");
      await write(path.join(src, "hi/images", name), bytes);
      await refuses(src, dest, new RegExp(`hi/index\\.md: .*images/${name}.*webp, png, jpg or gif`));
      await fs.rm(path.join(src, "hi"), { recursive: true });
    }
    await writePost(src, "hi", "true");
    await write(path.join(src, "hi/images/a.gif"), gif());
    await write(path.join(src, "hi/images/b.jpg"), progressiveJpeg());
    assert.deepEqual((await publishWords(src, dest)).published, ["hi"]);
  }));

test("publishWords refuses metadata hidden in comments or after the end of a picture", () =>
  withDirs(async (src, dest) => {
    const hidden = {
      "a.jpg": jpeg(segment(0xfe, "shot at home")),
      "b.jpg": Buffer.concat([jpeg(), jpeg(segment(0xe1, "Exif\0\0gps"))]),
      "c.jpg": Buffer.concat([progressiveJpeg(), Buffer.from("ftypmp4 gps")]),
      "d.png": Buffer.concat([png(), Buffer.from("trailer")]),
      "e.webp": Buffer.concat([webp(), Buffer.from("trailer")]),
      "f.gif": gif("XMP DataXMP<x/>"),
      "g.jpg": jpeg().subarray(0, -2),
    };
    for (const [name, bytes] of Object.entries(hidden)) {
      await writePost(src, "hi", "true");
      await write(path.join(src, "hi/images", name), bytes);
      await refuses(src, dest, new RegExp(`hi/index\\.md: .*images/${name}.*metadata`));
      await fs.rm(path.join(src, "hi"), { recursive: true });
    }
  }));

// The block Safari's engine puts in every PNG it saves, byte for byte: colour
// space and pixel size.
const safariExif =
  "4d4d002a000000080001876900040000000100000 01a00000000" +
  "0003a001000300000001000100 00a00200040000000100000640a003000400000001 0000042a00000000";

test("publishWords accepts the size-only EXIF block Safari writes into a PNG, and nothing beyond it", () =>
  withDirs(async (src, dest) => {
    const exif = Buffer.from(safariExif.replaceAll(" ", ""), "hex");
    assert.equal(exif.length, 68);
    await writePost(src, "hi", "true");
    await write(path.join(src, "hi/images/a.png"), png(["eXIf", exif]));
    assert.deepEqual((await publishWords(src, dest)).published, ["hi"]);

    const changed = (at, hex) => {
      const copy = Buffer.from(exif);
      copy.write(hex, at, "hex");
      return copy;
    };
    const dirty = {
      "a GPS pointer": changed(10, "8825"),
      "a camera maker": changed(28, "010f"),
      "text in place of a number": changed(30, "0002"),
      "a further block": changed(64, "00000008"),
      "bytes after the end": Buffer.concat([exif, Buffer.from("home")]),
      "a shortened block": exif.subarray(0, 40),
    };
    for (const [what, bytes] of Object.entries(dirty)) {
      await write(path.join(src, "hi/images/a.png"), png(["eXIf", bytes]));
      const out = await publishWords(src, dest);
      assert.deepEqual(out.held, ["hi"], what);
      assert.match(out.problems[0], /images\/a\.png carries/, what);
    }
  }));

test("publishWords refuses links, which would copy something other than what was checked", () =>
  withDirs(async (src, dest) => {
    await write(path.join(src, "draft/images/card.webp"), webp());
    await write(path.join(src, "hi/index.md"), post("true"));
    await fs.mkdir(path.join(src, "hi/images"), { recursive: true });
    await fs.symlink("../../draft/images/card.webp", path.join(src, "hi/images/card.webp"));
    await refuses(src, dest, /hi\/index\.md: images\/card\.webp is a link/);

    await fs.rm(path.join(src, "hi/images"), { recursive: true });
    await fs.symlink("../draft/images", path.join(src, "hi/images"));
    await refuses(src, dest, /hi\/index\.md: images is a link/);

    await fs.rm(path.join(src, "hi"), { recursive: true });
    await write(path.join(src, "draft/index.md"), post("true"));
    await fs.mkdir(path.join(src, "hi"));
    await fs.symlink("../draft/index.md", path.join(src, "hi/index.md"));
    const out = await publishWords(src, dest);
    assert.match(out.problems.join("\n"), /hi\/index\.md: index\.md is a link/);
    assert.equal(await exists(path.join(dest, "hi")), false);
  }));

test("postPicture gives the build the picture's URL and alt text, and nothing for a draft", () =>
  withDirs(async (src) => {
    await writePost(src, "hi", "true");
    await write(path.join(src, "hi/images/my shot.webp"), webp());
    const page = { inputPath: path.join(src, "hi/index.md"), filePathStem: "/words/hi/index" };
    const data = { published: true, description: "d", image: "images/my shot.webp", image_alt: " A shot. ", page };
    assert.deepEqual(postPicture(data), { url: "/words/hi/images/my%20shot.webp", alt: "A shot." });
    assert.equal(postPicture({ published: false, page }), false);
    for (const field of ["description", "image", "image_alt"])
      assert.throws(() => postPicture({ ...data, [field]: undefined }), new RegExp(`hi/index\\.md: .*"${field}"`));
  }));
