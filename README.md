# doyled-it.com

Personal site. Eleventy 3 (11ty) static build wrapped in a Cloudflare
Worker. Pastel HyperCard / cracktro aesthetic, cursor buddies, per-hobby
data cards (baseball, golf, music, movies), and a sardonic pixel-buddy
chatbot ("botty") that floats on every page and talks to Claude. Replaces
the prior al-folio Jekyll site (preserved on `legacy/al-folio`).

## Develop

```sh
npm install
npm run dev    # http://localhost:8080
```


## Post authorship labels

Every post shows who wrote what. Front matter in the words repo drives it:

- `intro`: markdown, written by the owner. Shown in a solid yellow block labelled "Written by Michael". Required when the body is AI-drafted.
- `body_by`: `ai` (default) or `owner`. `ai` shows the body in a dashed lilac block labelled "Drafted by AI". `owner` shows one "Written by Michael" block.
- `ai_model`: optional name shown beside the AI label, for example `Claude`.

A published post with an AI-drafted body and no `intro` fails the build (`authorship()` in `lib/words.mjs`). The feed carries the same labels as headings, puts the intro alone in `<summary>`, and adds an `authorship` `<category>`. Fixture posts for checking the look live in `tests/fixtures/words-sample/`; copy one into `src/words/` to preview it, and never commit it there.

## Post list, subtitles and pictures

`/words/` shows each published post as a card: picture, title, subtitle, date and authorship summary. The whole card is one link, the title. Two cards sit side by side on wide screens, and a lone first card spans the row.

A published post needs all of these in its front matter. A draft may leave them out.

- `description`: the subtitle.
- `image`: `images/<name>.webp`, `.png` or `.jpg`, a file in the post's `images/` folder, under 500 KB. The list crops it to 16:10, and it is also the post's `og:image`.
- `image_alt`: what the picture shows.

`lib/words.mjs` checks this in two places, and both name the post and the problem. The Eleventy build fails. The publish script (`scripts/publish-words.mjs`) holds that one post back: the site keeps whatever copy of it was already here, every other post and removal is still applied, and the script exits 2 so the workflow run goes red.

The publish script holds a published post back when:

- a field above is missing, or an AI-drafted body has no `intro`;
- the front matter is not valid YAML, read with the same parser the build uses (`vendor/js-yaml/`, a copy of the installed `js-yaml`; a test fails if the two differ, so copy it again after an upgrade);
- a file in `images/` is not a webp, png, jpg or gif, whatever its name says;
- a webp, png or jpg carries EXIF, XMP, comment or text metadata, or has data after the end of the image (a gif is only checked for XMP data), so a camera location cannot reach this public repo (the one exception is the colour space and pixel size block Safari adds to every PNG);
- `index.md`, `images/` or anything inside it is a link.

Pictures of unpublished posts are never copied here.

## Logo and favicons

The owner's logo sits in the card title bar (`src/_includes/logo.njk`, inline SVG so its strokes follow the bar's text color). The favicon set is `src/favicon.ico`, `src/favicon.svg` (follows `prefers-color-scheme`), `src/apple-touch-icon.png` and `src/site.webmanifest`. The tags live in one place, `lib/brand.mjs`: the Eleventy layout calls the `faviconTags` shortcode, and any HTML the Worker renders itself should import `faviconTags()` from the same module. `src/brand/` holds the master logo SVGs, `icon-512.png` and `cloudflare-login-400.png`, served at `/brand/`. The login image path is stable (`CLOUDFLARE_LOGIN_PATH`), with a light-stroke and a cream-backed alternate for other login backgrounds (`scripts/gen-login-variants.mjs` rebuilds them from the master); `src/_headers` caches `/brand/*` for a day with revalidation, never `immutable`. Source drawings come from the owner's logo project, variant a2.

## Link icons in the intro

Links in a post's `intro` show what they point at (`lib/link-kinds.mjs`, installed by the `markdown` filter in `.eleventy.js`). The owner writes plain markdown; the icon comes from the address:

| Target | Icon |
|---|---|
| `github.com/...` | GitHub mark (repo) |
| `doyled-it.com/words/<slug>/` | pen (a post here) |
| `<name>.doyled-it.com` | globe (live site) |
| anything else, including `doyled-it.com/projects/` | none |

A second target for the same phrase goes right after it as an icon-only chip: `[+](url "project name")`. Each icon link carries hidden text naming its kind, so purpose does not depend on the icon. The layout asks for `markdown("page")` (icons) and the feed for `markdown("feed")` (no svg, no classes, a "(kind)" label after each link); with no mode, links are left as written and chips are dropped. Post bodies are not touched. Icons are inline SVG from Simple Icons (CC0) and Lucide (ISC).

## Test

```sh
npm test
```

Unit tests cover résumé date filters, Last.fm caching, baseball stat
helpers, and cursor-buddy direction logic.

## Build

```sh
npm run build
```

Produces `_site/` including:

- Static HTML for all 9 cards (home, résumé, projects, words, music,
  movies, contact, baseball, golf)
- 8 short-URL redirect stubs (`/m`, `/cal`, `/gh`, `/p`, `/li`, `/s`,
  `/c`, `/w`) for the printed business card QR codes
- `resume.pdf` — copied from the committed `src/resume.pdf` (regenerated
  on `resume.json` changes via the `update-resume-pdf` workflow)

Individual steps (chained by `npm run build`):

| Script | What it does |
|---|---|
| `npm run build:bio` | Bundle `src/_data/bio-bundle.json` for the chatbot |
| `npm run build:site` | Run Eleventy → `_site/` |
| `npm run build:resume` | Regenerate `src/resume.pdf` (Puppeteer) |

For static-only iteration, `npm run build:eleventy` runs `build:bio` +
`build:site` (skips the resume PDF). This is also what Cloudflare runs on
deploy — Puppeteer can't run there, so the committed `src/resume.pdf` is
passthrough-copied.

## Hosting

Cloudflare Workers, configured by `wrangler.toml`. Pushing to `main`
triggers the CF GitHub integration → it runs `npm run build:eleventy`
then `npx wrangler deploy`. The Worker:

- Serves `_site/` as static assets via the `ASSETS` binding
- Routes `POST /api/chat` through `worker/index.js` to Claude (handles
  both opening-line "quip" mode and the full conversational "chat" mode
  used by the botty widget)

Botty uses Cloudflare Turnstile (invisible mode) + a per-IP daily rate
limit backed by a Workers KV namespace. After the first Turnstile solve,
the Worker mints a session token so subsequent chat sends skip the
Turnstile round-trip.

### Worker config (CF dashboard)

Variables / secrets the Worker needs:

| Name | Type | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | secret | Claude API access |
| `TURNSTILE_SECRET_KEY` | secret | Turnstile server-side verification |
| `LASTFM_USER` | build env var | Music card + bio bundle |
| `LASTFM_API_KEY` | build env var | Music card + bio bundle |
| `CARD_CHAT_DISABLED` | env var | `"true"` flips the chat kill switch |
| `RATE_LIMIT` (KV namespace) | binding | Per-IP rate limit + chat sessions |

## Hobby data

### Music card (Last.fm)

The music card pulls a rich slice of Last.fm at build time: total
scrobbles, recent + top tracks/artists/albums, a 12-week listening trend,
a 7×24 day-of-week × hour activity heatmap (in Pacific time), a genre
cloud aggregated from artist tags, and Apple Music + Last.fm deep links
on every item.

Local builds need credentials in `.env`:

```sh
cp .env.example .env
# edit .env with LASTFM_USER + LASTFM_API_KEY
npm run build
```

Without credentials the build succeeds and the card shows a stub.

### Refreshing hobby stats

All stats refresh scripts run **locally** (GHIN blocks datacenter IPs;
baseball pulls from a local Obsidian vault). Commit the resulting JSON
diff under `src/_data/`.

| Script | What it refreshes |
|---|---|
| `npm run update:stats` | Both — `update:baseball` + `update:golf` |
| `npm run update:baseball` | `src/_data/baseball.json` from `~/vaults/baseball` + SDABL league snapshots |
| `npm run update:golf` | `src/_data/golf-raw.json` from GHIN (needs `GHIN_USERNAME` + `GHIN_PASSWORD` in `.env`) |

`update:golf` uses the `doyled-it/ghin` fork (pinned in `package.json`)
which tolerates GHIN's current response shape. Baseball also has a CI
fallback in `.github/workflows/update-stats.yml`.

## Botty (the chat widget)

A pixel-buddy chatbot widget pinned to every page. Resting on the
bottom-right of the viewport, he blinks/smirks/shifts via a 19-expression
SVG face, fires page-aware quips, and opens a chat panel on click.

Two modes share one endpoint (`POST /api/chat`):

- **Quip mode** — short opening lines. After 4s of dwell (or ~250px of
  mouse movement), botty pops a contextual one-liner. Most fire from a
  local 175+ entry quip bank (`src/_data/botty-quips.json`); the first
  fresh-page quip optionally calls Claude for an LLM-generated greeting
  using collected visitor signals.
- **Chat mode** — full Q&A about Michael (work, hobbies, publications,
  recent GitHub activity, listening habits). Strictly scoped: refuses
  off-topic questions and prompt-injection attempts, capped at 4
  sentences and 250 output tokens, redirects to email for anything
  substantive.

The Worker calls Claude Haiku 4.5 with a build-time-bundled bio as a
cached system prompt. The bundle (`src/_data/bio-bundle.json`, gitignored)
is built by `scripts/compile-bio.mjs` and combines:

- `src/_data/bio.json` — hand-curated voice guide + hobbies
- `src/_data/baseball.json` — per-season summary stats
- `src/_data/golf-raw.json` — current handicap + last 5 rounds
- `src/_data/resume.json` — publications with summaries
- GitHub public API — recent repos, top languages, follower count
- Last.fm — top tracks/artists/albums, listening hours, peak hour/day,
  discovery rate, full genre cloud

### Visitor signals (for quip selection)

Botty collects a wide signal panel in the browser: timezone, language,
referer, browser/platform, mac chip (WebGL renderer probe), battery
level + charging, connection type, screen aspect (ultrawide/vertical),
high-refresh-rate display, dark/reduced-motion prefs, GPC/DNT, WebGPU
support, PWA-installed, touch-on-desktop, cores/RAM, storage quota,
reload count, etc. Quips trigger on any combination via predicate
suffixes (`_gte`, `_lte`, `_starts`, `_contains`, `_not`, `_len_gte`)
and weight to bias the surprising lines over generic filler.

## Repository layout

```
.eleventy.js                  # 11ty config
wrangler.toml                 # Cloudflare Worker config
worker/
  index.js                    # Worker entrypoint (POST /api/chat)
lib/                          # pure modules with unit tests
  lastfm-core.mjs             # rich Last.fm fetch + derivations
  apple-music.mjs             # iTunes Search → Apple Music URL resolver
  baseball-filters.mjs
  golf-transform.mjs
  resume-filters.mjs
  botty-quips.mjs             # quip predicate evaluator + weighted picker
  botty-engagement.mjs        # dwell/mouse engagement state machine
scripts/
  build-resume-pdf.mjs        # hackmyresume → puppeteer pipeline
  compile-bio.mjs             # builds bio-bundle.json for the chatbot
  sync-stats.mjs              # update:baseball — pull baseball + SDABL
  fetch-golf.mjs              # update:golf — pull GHIN → golf-raw.json
  gen-*.mjs                   # node-canvas pixel-art generators
src/
  _data/                      # site constants, cards, résumé, hobby JSON
    botty-quips.json          # quip bank (175+ weighted, predicate-keyed)
    dataUpdated.js            # YYYY-MM-DD of last stats commit (for footer)
    pkg.js                    # exposes package.json version (for footer)
  _includes/
    botty.njk                 # widget markup (sprite + bubble + panel + SVG face)
    footer.njk                # version + data-refresh date footer
  assets/css/botty.css
  assets/js/botty.js          # browser orchestrator (face loop, swim, quips)
  words/                      # markdown posts, copied from the private doyled-it/words repo by its publish workflow (edits here get overwritten or deleted)
  *.njk                       # 9 cards + resume-print + sitemap + redirect
tests/                        # node:test unit tests
vendor/                       # vendored npm packages
.github/workflows/
  update-stats.yml            # weekly Sun 6am UTC: refresh baseball + golf
  update-resume-pdf.yml       # on resume.json change: regen src/resume.pdf
  version-bump.yml            # on PR merge: read version:* labels, bump + tag
  release.yml                 # on tag push (or dispatch): create GH release
```

## Versioning + releases

PRs labelled `version:major` / `version:minor` / `version:patch` trigger
`version-bump.yml` on merge: it bumps `package.json`, prepends a
`CHANGELOG.md` entry, commits with `[skip ci]`, tags `vX.Y.Z`, then
explicitly dispatches `release.yml` to create the GitHub release with
auto-generated notes. The footer shows the current version (linked to its
release) plus `data YYYY-MM-DD` — the date of the most recent commit
touching the live stats files.
