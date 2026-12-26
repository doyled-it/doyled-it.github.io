import { test } from "node:test";
import assert from "node:assert/strict";
import { isOverviewPath, isOverviewPage, normalizePath } from "../lib/overview-path.mjs";

const gated = [
  "/overview",
  "/overview/",
  "/overview//",
  "//overview",
  "/overview/index.html",
  "/overview/index",
  "/overview/anything/else",
  "/Overview",
  "/OVERVIEW/",
  "/OvErViEw/Index.HTML",
  "/overview.html",
  "/overview.",
  "/overview..",
  "/overview./",
  "/overview/.",
  "/overview/./",
  "/overview/../overview",
  "/foo/../overview",
  "/foo/%2e%2e/overview",
  "/foo/%2E%2E/overview/",
  "/%6Fverview",
  "/%6fVERVIEW/",
  "/overvi%65w/index.html",
  "/overview%2F",
  "/overview%2findex.html",
  "/overview%2Findex.html",
  "/%2foverview",
  "/overview%2e",
  "/overview%2e/",
  "/overview%252e",
  "/%256Fverview",
  "/overview%00",
  "/overview%00.html",
  "/overview%20",
  "/overview;x",
  "/overview%5Cindex.html",
  "/overview\\index.html",
  "/\\overview",
  "/.//overview",
  "/overview/%2e%2e/%2e%2e/overview",
  "/overview/index.html/",
  "/overview/index.html.",
];

const open = ["/", "/projects/", "/overviewer", "/overview-x", "/overview_x", "/my/overview", "/words/overview/", "/api/chat", "/projects/overview"];

test("every variant of the overview path is gated", () => {
  for (const p of gated) {
    assert.equal(isOverviewPath(`https://example.test${p}`), true, `should gate ${p}`);
  }
});

test("unrelated paths are not gated", () => {
  for (const p of open) {
    assert.equal(isOverviewPath(`https://example.test${p}`), false, `should not gate ${p}`);
  }
});

test("a malformed percent escape still gates the overview prefix", () => {
  assert.equal(isOverviewPath("https://example.test/overview%E0%A4%A"), true);
  assert.equal(isOverviewPath("https://example.test/overview/%zz"), true);
});

test("normalizePath collapses slashes, dots and case", () => {
  assert.equal(normalizePath("//Overview/./x/../"), "/overview");
  assert.equal(normalizePath("/overview%2f%2fIndex"), "/overview/index");
});

test("only the bare page path is the page itself", () => {
  for (const p of ["/overview", "/overview/", "/Overview//", "/overview/./", "/overview%2F"]) {
    assert.equal(isOverviewPage(`https://example.test${p}`), true, p);
  }
  for (const p of ["/overview/index.html", "/overview/x", "/overview.html", "/overview/data"]) {
    assert.equal(isOverviewPage(`https://example.test${p}`), false, p);
  }
});
