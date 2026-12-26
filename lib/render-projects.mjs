// Renders the public projects snapshot into the HTML rows for /projects/.
// Pure: no I/O, no globals. The Worker calls it per request and swaps the
// result into the static shell. Every snapshot string is escaped, URLs are
// limited to http(s), and sprite names are limited to a safe character set.

import { siteLink } from "./site-link.mjs";

export const FORGES = { github: "https://github.com/", codeberg: "https://codeberg.org/" };
export const CI_LABELS = {
  passing: ["pass", "passing"],
  failing: ["fail", "failing"],
  running: ["ip", "running"],
  none: ["none", "no CI"],
  unknown: ["none", "CI unknown"],
};
export const GLYPH_SECTION = '<span class="projects-section-icon glyph" aria-hidden="true">◆</span>';

export const EMPTY_HTML =
  '<p class="projects-empty">The project list is unavailable right now. Try again in a few minutes.</p>';

export const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const safeUrl = (u) => (typeof u === "string" && /^https?:\/\//i.test(u) ? u : "");

export function ageLabel(iso, now = new Date()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const days = Math.floor((now.getTime() - t) / 86400000);
  return days <= 0 ? "today" : `${days}d ago`;
}

export function hoursAgoLabel(iso, now = new Date()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "update time unknown";
  const hours = Math.floor((now.getTime() - t) / 3600000);
  if (hours < 1) return "updated under 1 h ago";
  if (hours < 48) return `updated ${hours} h ago`;
  return `updated ${Math.floor(hours / 24)} d ago`;
}

export function repoUrl(p) {
  const base = FORGES[p.host] || FORGES.github;
  return typeof p.repo === "string" && /^[\w.-]+\/[\w.-]+$/.test(p.repo) ? base + p.repo : safeUrl(p.url);
}

function staleMarker(snapshot, p, now) {
  const err = snapshot.sources?.[p.host || "github"]?.error;
  if (!err) return "";
  return ` <span class="stale">stale</span> <span class="sub">${esc(hoursAgoLabel(err.lastGoodAt, now))}</span>`;
}

export function renderRoadmap(p) {
  const r = p.roadmap;
  if (!r || typeof r !== "object") return "";
  const done = Number(r.issuesDone) || 0;
  const total = Number(r.issuesTotal) || 0;
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const rows = [
    `<div class="rm-row"><span class="k">roadmap</span> <span class="ver">v${esc(r.version)}</span> ` +
      `<span class="bar" role="img" aria-label="${done} of ${total} issues done"><i style="width:${pct}%"></i></span> ` +
      `<span class="sub">${done}/${total} issues done</span></div>`,
  ];
  const e = r.currentEpic;
  if (e) {
    const blocked = Number(e.blocked) || 0;
    rows.push(
      `<div class="rm-row"><span class="k">epic</span> ${esc(e.name)} ` +
        `<span class="pill ip">${Number(e.inProgress) || 0} in progress</span> ` +
        `<span class="pill ${blocked > 0 ? "bl" : "z"}">${blocked} blocked</span></div>`
    );
  }
  const t = r.latestTimeline;
  if (t) {
    rows.push(`<div class="rm-row"><span class="k">latest</span> <span class="sub">${esc(t.date)}</span> ${esc(t.title)}</div>`);
  }
  return `\n  <div class="rm">\n  ${rows.join("\n  ")}\n</div>`;
}

function renderRow(snapshot, p, now) {
  const link = safeUrl(p.url) || repoUrl(p);
  const name = link
    ? `<a class="pj-name" href="${esc(link)}"><strong>${esc(p.name)}</strong></a>`
    : `<span class="pj-name"><strong>${esc(p.name)}</strong></span>`;
  const repo = repoUrl(p);
  const road = safeUrl(p.roadmapUrl);
  const links = [repo && `<a href="${esc(repo)}">[repo]</a>`, road && `<a href="${esc(road)}">[roadmap]</a>`, siteLink(p, esc)]
    .filter(Boolean)
    .join(" ");
  const desc = p.description ? esc(p.description) : '<span class="sub">no description</span>';
  const rel = p.latestRelease
    ? `${esc(p.latestRelease.name)}${p.latestRelease.date ? ` <span class="sub">${esc(p.latestRelease.date)}</span>` : ""}`
    : '<span class="sub">none yet</span>';
  const age = ageLabel(p.lastPush, now) || '<span class="sub">unknown</span>';
  const status = p.ci?.status;
  const [dot, ciText] = (typeof status === "string" && Object.hasOwn(CI_LABELS, status) ? CI_LABELS[status] : CI_LABELS.unknown);
  const ciUrl = safeUrl(p.ci?.url);
  const ci = `<span class="dot ${dot}"></span>${ciUrl ? `<a href="${esc(ciUrl)}">${ciText}</a>` : ciText}`;
  return (
    `<li class="pj${p.roadmap ? " pj-rm" : ""}">\n` +
    `  <div class="pj-head">${name} <span class="badge public">${esc(p.visibility || "public")}</span>${staleMarker(snapshot, p, now)}` +
    `<span class="pj-links">${links}</span></div>\n` +
    `  <p class="pj-desc">${desc}</p>\n` +
    `  <div class="pj-meta"><span class="k">release</span> ${rel}<span class="k">commit</span> ${age}<span class="k">CI</span> ${ci}</div>` +
    `${renderRoadmap(p)}\n</li>`
  );
}

// Groups projects by section (snapshot order) and renders each group as a
// section box. `rowFn(snapshot, project, now)` renders one row. Returns "" when
// no project is usable.
export function renderGroups(snapshot, now, rowFn) {
  const projects = snapshot && typeof snapshot === "object" ? snapshot.projects : null;
  if (!Array.isArray(projects)) return "";
  const groups = new Map();
  for (const p of projects) {
    if (!p || typeof p !== "object" || !p.name) continue;
    const key = p.section || "Projects";
    if (!groups.has(key)) groups.set(key, { sprite: p.sprite, items: [] });
    groups.get(key).items.push(p);
  }
  return [...groups]
    .map(([title, g]) => {
      const icon = /^[a-z0-9-]+$/.test(g.sprite || "")
        ? `<img src="/assets/sprites/projects/${g.sprite}.png" alt="" class="projects-section-icon">`
        : GLYPH_SECTION;
      return (
        `<section class="projects-section"><header class="projects-section-head">${icon}<h3>${esc(title)}</h3></header>` +
        `<ul class="pj-list">${g.items.map((p) => rowFn(snapshot, p, now)).join("")}</ul></section>`
      );
    })
    .join("");
}

export function renderProjectRows(snapshot, now = new Date()) {
  const projects = snapshot && typeof snapshot === "object" ? snapshot.projects : null;
  if (!Array.isArray(projects) || projects.length === 0) return EMPTY_HTML;
  return renderGroups(snapshot, now, renderRow) || EMPTY_HTML;
}
