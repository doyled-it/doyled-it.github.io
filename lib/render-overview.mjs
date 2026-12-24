// Renders the private overview snapshot (projects half) into the HTML that the
// Worker swaps into the static /overview/ shell. Pure: no I/O. Same safety
// properties as render-projects.mjs: every snapshot string is escaped, only
// http(s) URLs are linked, sprite names are restricted, and odd data never
// throws a type error that could turn into a 500.

import {
  CI_LABELS,
  ageLabel,
  esc,
  hoursAgoLabel,
  renderGroups,
  renderRoadmap,
  repoUrl,
  safeUrl,
} from "./render-projects.mjs";
import { siteLink } from "./site-link.mjs";

export const EMPTY_OVERVIEW_HTML =
  '<p class="projects-empty">The overview is unavailable right now. Try again in a few minutes.</p>';
const NO_PROJECTS_HTML = '<p class="projects-empty">No projects in the snapshot yet.</p>';

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function sourceEntries(snapshot) {
  return isObj(snapshot?.sources) ? Object.entries(snapshot.sources).filter(([, s]) => isObj(s)) : [];
}

const isBad = (s) => isObj(s.error) || s.unavailable === true;

function sourceFor(snapshot, p) {
  const host = p.host === "codeberg" ? "codeberg" : "github";
  const src = isObj(snapshot?.sources) && Object.hasOwn(snapshot.sources, host) ? snapshot.sources[host] : null;
  return isObj(src) ? src : null;
}

function statusMarker(snapshot, p, now) {
  const src = sourceFor(snapshot, p);
  if (!src) return "";
  if (isObj(src.error)) {
    return ` <span class="stale">stale</span> <span class="sub">${esc(hoursAgoLabel(src.error.lastGoodAt, now))}</span>`;
  }
  if (src.unavailable === true) return ' <span class="stale">source unavailable</span>';
  return "";
}

function relatedRepos(p) {
  if (!Array.isArray(p.relatedRepos)) return "";
  const links = p.relatedRepos
    .filter((r) => isObj(r) && r.repo)
    .map((r) => {
      const u = safeUrl(r.url);
      return u ? `<a href="${esc(u)}">${esc(r.repo)}</a>` : `<span class="sub">${esc(r.repo)}</span>`;
    });
  return links.length ? `\n  <div class="pj-related"><span class="k">related</span> ${links.join(" ")}</div>` : "";
}

function renderRow(snapshot, p, now) {
  const priv = p.visibility === "private";
  const badge = `<span class="badge ${priv ? "private" : "public"}">${priv ? "private" : "public"}</span>`;
  const desc = p.description || p.goal;
  const descHtml = desc ? esc(desc) : '<span class="sub">no description</span>';
  const road = safeUrl(p.roadmapUrl);
  const roadLink = road ? `<a href="${esc(road)}">[roadmap]</a>` : "";

  if (p.roadmapOnly === true) {
    return (
      `<li class="pj pj-rm">\n` +
      `  <div class="pj-head"><span class="pj-name"><strong>${esc(p.name)}</strong></span> ${badge} <span class="stale">roadmap only</span>` +
      `<span class="pj-links">${[roadLink, siteLink(p, esc)].filter(Boolean).join(" ")}</span></div>\n` +
      `  <p class="pj-desc">${descHtml}</p>${relatedRepos(p)}${renderRoadmap(p)}\n</li>`
    );
  }

  const link = safeUrl(p.url) || repoUrl(p);
  const name = link
    ? `<a class="pj-name" href="${esc(link)}"><strong>${esc(p.name)}</strong></a>`
    : `<span class="pj-name"><strong>${esc(p.name)}</strong></span>`;
  const repo = repoUrl(p);
  const links = [repo && `<a href="${esc(repo)}">[repo]</a>`, roadLink, siteLink(p, esc)].filter(Boolean).join(" ");
  const rel = isObj(p.latestRelease)
    ? `${esc(p.latestRelease.name)}${p.latestRelease.date ? ` <span class="sub">${esc(p.latestRelease.date)}</span>` : ""}`
    : '<span class="sub">none yet</span>';
  const age = ageLabel(p.lastPush, now) || '<span class="sub">unknown</span>';
  const status = p.ci?.status;
  const [dot, ciText] = typeof status === "string" && Object.hasOwn(CI_LABELS, status) ? CI_LABELS[status] : CI_LABELS.unknown;
  const ciUrl = safeUrl(p.ci?.url);
  const ci = `<span class="dot ${dot}"></span>${ciUrl ? `<a href="${esc(ciUrl)}">${ciText}</a>` : ciText}`;
  return (
    `<li class="pj${p.roadmap ? " pj-rm" : ""}">\n` +
    `  <div class="pj-head">${name} ${badge}${statusMarker(snapshot, p, now)}<span class="pj-links">${links}</span></div>\n` +
    `  <p class="pj-desc">${descHtml}</p>\n` +
    `  <div class="pj-meta"><span class="k">release</span> ${rel}<span class="k">commit</span> ${age}<span class="k">CI</span> ${ci}</div>` +
    `${renderRoadmap(p)}\n</li>`
  );
}

function renderStrip(snapshot, projects) {
  const usable = projects.filter((p) => isObj(p) && p.name);
  const withRoadmap = usable.filter((p) => isObj(p.roadmap)).length;
  const blocked = usable.filter((p) => Number(p.roadmap?.currentEpic?.blocked) > 0).length;
  const bad = sourceEntries(snapshot).filter(([, s]) => isBad(s)).length;
  const stat = (n, label, alert) => `<div class="ov-stat${alert ? " alert" : ""}"><b>${n}</b><span>${label}</span></div>`;
  return (
    `<div class="ov-strip">` +
    stat(usable.length, "projects") +
    stat(withRoadmap, "with roadmaps") +
    stat(blocked, "projects with blocked issues", blocked > 0) +
    stat(bad, "sources stale or unavailable", bad > 0) +
    `</div>`
  );
}

function renderSources(snapshot, now) {
  const items = sourceEntries(snapshot).map(([name, s]) => {
    let dot = "pass";
    let text = `ok <span class="sub">fetched ${esc(hoursAgoLabel(s.fetchedAt, now).replace(/^updated /, ""))}</span>`;
    if (isObj(s.error)) {
      dot = "fail";
      const msg = s.error.message ? ` ${esc(s.error.message)}` : "";
      text = `<span class="stale">stale</span> <span class="sub">${esc(hoursAgoLabel(s.error.lastGoodAt, now))}</span>${msg}`;
    } else if (s.unavailable === true) {
      dot = "none";
      text = `<span class="stale">unavailable</span>${s.note ? ` <span class="sub">${esc(s.note)}</span>` : ""}`;
    }
    return `<li class="ov-source"><span class="dot ${dot}"></span><strong>${esc(name)}</strong> ${text}</li>`;
  });
  if (items.length === 0) return "";
  return `<section class="projects-section ov-sources"><header class="projects-section-head"><span class="projects-section-icon glyph" aria-hidden="true">◆</span><h3>Sources</h3></header><ul class="ov-source-list">${items.join("")}</ul></section>`;
}

export function renderOverviewRows(snapshot, now = new Date()) {
  const projects = isObj(snapshot) ? snapshot.projects : null;
  if (!Array.isArray(projects)) return EMPTY_OVERVIEW_HTML;
  const strip = renderStrip(snapshot, projects);
  const groups = renderGroups(snapshot, now, renderRow);
  return strip + renderSources(snapshot, now) + (groups || NO_PROJECTS_HTML);
}
