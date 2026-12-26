import { test } from "node:test";
import assert from "node:assert/strict";
import MarkdownIt from "markdown-it";
import { linkKind, renderWithLinkKinds } from "../lib/link-kinds.mjs";

const md = new MarkdownIt();
const render = (s, mode) => renderWithLinkKinds(md, s, mode);

test("linkKind sorts targets by what they are", () => {
  assert.equal(linkKind("https://github.com/doyled-it/big-eiffel"), "repo");
  assert.equal(linkKind("https://www.github.com/hey-sotto/sotto"), "repo");
  assert.equal(linkKind("https://doyled-it.com/words/big-eiffel/"), "post");
  assert.equal(linkKind("/words/big-eiffel/"), "post");
  assert.equal(linkKind("https://sotto.doyled-it.com"), "site");
  assert.equal(linkKind("https://blueberries.doyled-it.com/calc/"), "site");
});

test("linkKind leaves everything else plain", () => {
  assert.equal(linkKind("https://doyled-it.com/projects/"), null);
  assert.equal(linkKind("https://doyled-it.com/words/"), null);
  assert.equal(linkKind("https://doyled-it.com/"), null);
  assert.equal(linkKind("https://www.doyled-it.com/"), null);
  assert.equal(linkKind("https://example.com/"), null);
  assert.equal(linkKind("https://github.com.evil.example/x"), null);
  assert.equal(linkKind("https://evildoyled-it.com/"), null);
  assert.equal(linkKind("mailto:a@b.c"), null);
  assert.equal(linkKind("#anchor"), null);
  assert.equal(linkKind(""), null);
});

test("page mode adds an icon and a hidden purpose to a plain link", () => {
  const html = render("[reclaim our data](https://github.com/doyled-it/obsidian-baseball)", "page");
  assert.match(html, /<a href="https:\/\/github\.com\/doyled-it\/obsidian-baseball" class="link-kind link-kind--repo"/);
  assert.match(html, /reclaim our data<svg[^>]*aria-hidden="true"[^>]*focusable="false"/);
  assert.match(html, /<span class="visually-hidden"> \(GitHub repository\)<\/span><\/a>/);
});

test("the title names the project in the hidden text and the tooltip", () => {
  const html = render('[x](https://github.com/doyled-it/ogham "ogham")', "page");
  assert.match(html, /\(ogham, GitHub repository\)/);
  assert.match(html, /title="ogham, GitHub repository"/);
});

test("a + link is an icon-only chip with a name from its title", () => {
  const html = render('[phrase](https://sotto.doyled-it.com)[+](https://github.com/hey-sotto/sotto "sotto")', "page");
  assert.match(html, /link-kind link-kind--repo link-kind--chip/);
  assert.match(html, /<span class="visually-hidden">sotto, GitHub repository<\/span>/);
  assert.doesNotMatch(html, />\+</);
  assert.match(html, /phrase<svg/);
});

test("an empty-text link is a chip too", () => {
  const html = render('[](https://doyled-it.com/words/x/ "x")', "page");
  assert.match(html, /link-kind--post link-kind--chip/);
  assert.match(html, /x, post on this blog/);
});

test("a + link to an unrecognised target is left alone", () => {
  assert.equal(render("[+](https://example.com/)", "page"), '<p><a href="https://example.com/">+</a></p>\n');
});

test("plain links keep working untouched", () => {
  assert.equal(render("[projects](https://doyled-it.com/projects/)", "page"), '<p><a href="https://doyled-it.com/projects/">projects</a></p>\n');
});

test("feed mode has no svg and no class, only a readable label", () => {
  const html = render('[reclaim our data](https://github.com/doyled-it/obsidian-baseball "obsidian-baseball")[+](https://sotto.doyled-it.com "sotto")', "feed");
  assert.doesNotMatch(html, /<svg|class=|visually-hidden/);
  assert.match(html, /<a href="https:\/\/github\.com\/doyled-it\/obsidian-baseball">reclaim our data<\/a> \(obsidian-baseball, GitHub repository\)/);
  assert.match(html, /<a href="https:\/\/sotto\.doyled-it\.com">sotto \(live site\)<\/a>/);
});

test("plain mode (the default) drops chips and decorates nothing", () => {
  const html = render('[phrase](https://github.com/doyled-it/a "a")[+](https://sotto.doyled-it.com "sotto") tail');
  assert.equal(html, '<p><a href="https://github.com/doyled-it/a" title="a">phrase</a> tail</p>\n');
});

test("titles are escaped", () => {
  const html = render('[x](https://github.com/doyled-it/a "<b>&")', "page");
  assert.doesNotMatch(html, /<b>/);
});

test("rendering one string does not leak state into the next", () => {
  render("[a](https://github.com/doyled-it/a)", "page");
  assert.equal(render("[a](https://github.com/doyled-it/a)"), '<p><a href="https://github.com/doyled-it/a">a</a></p>\n');
});

test("feed mode keeps chips apart from the text before them", () => {
  const html = render('[a](https://github.com/doyled-it/a "a")[+](https://github.com/doyled-it/b "b")[+](https://sotto.doyled-it.com "c")', "feed");
  assert.match(html, /\(a, GitHub repository\) <a [^>]*>b \(GitHub repository\)<\/a> <a [^>]*>c \(live site\)<\/a>/);
});
