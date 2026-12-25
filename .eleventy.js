import { dateRange, yearOf } from "./lib/resume-filters.mjs";
import { statColor } from "./lib/baseball-filters.mjs";
import pluginRss from "@11ty/eleventy-plugin-rss";
import fs from "node:fs";
import { isPublished, publishedPosts } from "./lib/words.mjs";
import { faviconTags } from "./lib/brand.mjs";
import { renderWithLinkKinds } from "./lib/link-kinds.mjs";

export default function (eleventyConfig) {
  eleventyConfig.setInputDirectory("src");
  eleventyConfig.setOutputDirectory("_site");
  eleventyConfig.setIncludesDirectory("_includes");
  eleventyConfig.setDataDirectory("_data");
  eleventyConfig.addPlugin(pluginRss);

  eleventyConfig.addPassthroughCopy({ "src/assets": "assets" });
  eleventyConfig.addPassthroughCopy("CNAME");
  for (const f of ["favicon.svg", "favicon.ico", "apple-touch-icon.png", "site.webmanifest", "_headers"])
    eleventyConfig.addPassthroughCopy(`src/${f}`);
  eleventyConfig.addPassthroughCopy("src/brand");
  eleventyConfig.addShortcode("faviconTags", () => faviconTags("    "));
  eleventyConfig.addPassthroughCopy("src/robots.txt");
  eleventyConfig.addPassthroughCopy({ "src/resume.pdf": "resume.pdf" });
  for (const slug of fs.readdirSync("src/words")) {
    const md = `src/words/${slug}/index.md`;
    if (fs.existsSync(md) && isPublished(fs.readFileSync(md, "utf8")))
      eleventyConfig.addPassthroughCopy(`src/words/${slug}/images`);
  }
  // Post images are copied as is, never built: a stray .md or .11ty.js in there
  // would otherwise run as a template (and a .11ty.js fails the whole build).
  eleventyConfig.ignores.add("src/words/*/images/**");
  eleventyConfig.addPassthroughCopy({ lib: "lib" });
  eleventyConfig.addPassthroughCopy({ "src/_data/botty-quips.json": "botty-quips.json" });

  eleventyConfig.addWatchTarget("src/_data/baseball.json");
  eleventyConfig.addWatchTarget("src/_data/league.json");

  eleventyConfig.setServerOptions({ port: 8080, showAllHosts: false });

  eleventyConfig.addFilter("readableDate", (d) => {
    const date = d instanceof Date ? d : new Date(d);
    return date.toLocaleDateString("en-US", {
      year: "numeric", month: "long", day: "numeric",
      timeZone: "UTC",
    });
  });

  eleventyConfig.addFilter("dateToISOString", (d) => {
    const date = d instanceof Date ? d : new Date(d);
    return date.toISOString();
  });

  // Renders a front matter string (a post's intro) with the site's own markdown
  // library, so it matches post bodies exactly. No extra dependency. The optional
  // mode ("page" or "feed") adds link-kind icons or labels (lib/link-kinds.mjs);
  // without it links come out as written, and icon-only chips are dropped.
  let md;
  eleventyConfig.amendLibrary("md", (lib) => { md = lib; });
  eleventyConfig.addFilter("markdown", (s, mode) => {
    if (!md) throw new Error('the "markdown" filter ran before Eleventy created its markdown library');
    return renderWithLinkKinds(md, s, mode);
  });

  eleventyConfig.addFilter("dateRange", dateRange);
  eleventyConfig.addFilter("yearOf", yearOf);
  eleventyConfig.addFilter("statColor", statColor);
  eleventyConfig.addFilter("fmtRate", (v, places = 3) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return "—";
    return n.toFixed(places);
  });
  eleventyConfig.addFilter("fmtPct", (v, places = 1) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return "—";
    return (n * 100).toFixed(places) + "%";
  });
  eleventyConfig.addFilter("number", (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return "—";
    return n.toLocaleString("en-US");
  });

  eleventyConfig.addCollection("words", (collection) =>
    publishedPosts(collection.getFilteredByGlob("src/words/*/index.md"))
  );

  return {
    templateFormats: ["njk", "md", "html", "11ty.js"],
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: "njk",
  };
}
