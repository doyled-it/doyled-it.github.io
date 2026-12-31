import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isPublished, wordsPermalink, publishedPosts, publishWords, authorship, frontMatterValue, postPicture } from "../lib/words.mjs";
import { webp, png, jpeg, chunk, segment } from "./fixtures/images.mjs";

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
  const all = { title: "a", published, description: "What it is about.", image: "images/card.webp", image_alt: "A picture.", ...fields };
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
    await write(path.join(src, "hi/images/a.png"), "png");
    await write(path.join(src, "hi/.DS_Store"), "x");
    await writePost(src, "wip", "false");
    const out = await publishWords(src, dest);
    assert.deepEqual(out, { published: ["hi"], removed: [] });
    assert.equal(await fs.readFile(path.join(dest, "hi/index.md"), "utf8"), post("true"));
    assert.equal(await fs.readFile(path.join(dest, "hi/images/a.png"), "utf8"), "png");
    assert.equal(await exists(path.join(dest, "hi/.DS_Store")), false);
    assert.equal(await exists(path.join(dest, "wip")), false);
  }));

test("publishWords removes folders that became drafts or lost their source", () =>
  withDirs(async (src, dest) => {
    await write(path.join(src, "now-draft/index.md"), post("false"));
    await write(path.join(dest, "now-draft/index.md"), post("true"));
    await write(path.join(dest, "gone/index.md"), post("true"));
    const out = await publishWords(src, dest);
    assert.deepEqual(out, { published: [], removed: ["gone", "now-draft"] });
    assert.equal(await exists(path.join(dest, "gone")), false);
    assert.equal(await exists(path.join(dest, "now-draft")), false);
  }));

test("publishWords drops images deleted from the source", () =>
  withDirs(async (src, dest) => {
    await writePost(src, "hi", "true");
    await write(path.join(src, "hi/images/a.png"), "png");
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
      assert.deepEqual(out, { published: [], removed: [] });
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
    await write(path.join(src, "hi/images/a.png"), "png");
    await write(path.join(src, "hi/images/deep/b.png"), "png2");
    await write(path.join(src, "hi/images/.hidden"), "x");
    await publishWords(src, dest);
    assert.equal(await exists(path.join(dest, "hi/notes.md")), false);
    assert.equal(await exists(path.join(dest, "hi/x.11tydata.js")), false);
    assert.equal(await fs.readFile(path.join(dest, "hi/index.md"), "utf8"), post("true"));
    assert.equal(await fs.readFile(path.join(dest, "hi/images/a.png"), "utf8"), "png");
    assert.equal(await fs.readFile(path.join(dest, "hi/images/deep/b.png"), "utf8"), "png2");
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

test("frontMatterValue reads the YAML the editor writes", () => {
  const value = (lines) => frontMatterValue(`---\n${lines}\nnext: x\n---\nbody: no`, "description");
  assert.equal(value("description: plain words # note"), "plain words");
  assert.equal(value("description: C# and a#b #tag"), "C# and a#b");
  assert.equal(value('description: "quoted # kept"'), "quoted # kept");
  assert.equal(value("description: 'it''s here'"), "it's here");
  assert.equal(value("description: >-\n  folded\n  text"), "folded text");
  assert.equal(value("description: |-\n  block # kept"), "block # kept");
  assert.equal(value("description: starts here\n  and goes on"), "starts here and goes on");
  assert.equal(value("description:\n  on the next line"), "on the next line");
  for (const empty of ["description:", "description: ''", 'description: ""', "description: null", "description: ~", "description: '   '", "description: >-", "description: []", "other: 1"])
    assert.equal(value(empty), "", empty);
  assert.equal(frontMatterValue("---\ntitle: a\n---\ndescription: in the body", "description"), "");
  assert.equal(frontMatterValue("---\r\ndescription: crlf\r\n---\r\nbody", "description"), "crlf");
});

const refuses = (src, dest, pattern) => assert.rejects(publishWords(src, dest), pattern);

test("publishWords refuses a published post missing a subtitle, picture or alt text, naming post and field", () =>
  withDirs(async (src, dest) => {
    for (const [field, value] of [["description", null], ["description", "''"], ["image", null], ["image", "''"], ["image_alt", null], ["image_alt", "'  '"]]) {
      await writePost(src, "hi", "true", { [field]: value });
      await refuses(src, dest, new RegExp(`hi/index\\.md: .*"${field}"`));
    }
  }));

test("publishWords reports every problem at once and writes nothing", () =>
  withDirs(async (src, dest) => {
    await writePost(src, "good", "true");
    await writePost(src, "bad", "true", { description: null });
    await writePost(src, "worse", "true", { image: null });
    await write(path.join(dest, "gone/index.md"), "old");
    await refuses(src, dest, (e) => /bad\/index\.md.*description/.test(e.message) && /worse\/index\.md.*image/.test(e.message));
    assert.equal(await exists(path.join(dest, "good")), false);
    assert.equal(await exists(path.join(dest, "gone/index.md")), true);
  }));

test("publishWords lets a draft lack everything, and never copies a draft's picture", () =>
  withDirs(async (src, dest) => {
    await writePost(src, "bare", "false", { description: null, image: null, image_alt: null });
    await writePost(src, "ready", "false");
    await write(path.join(src, "rough/index.md"), post("false", { image: "images/nope.webp" }));
    assert.deepEqual(await publishWords(src, dest), { published: [], removed: [] });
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
