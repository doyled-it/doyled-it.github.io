// Renders the homelab snapshot (written by the homelab checker, schema kind
// "homelab" version 1) into the HTML block the Worker swaps into the private
// /overview shell. Pure: no I/O, no globals.
//
// Freshness comes from source.fetchedAt (generatedAt when that key is absent):
//   age <= FRESH_MS            fresh        normal block, "Checked N min ago"
//   FRESH_MS < age <= SILENT_MS stale       last data kept, STALE marker, items muted
//   age > SILENT_MS, no valid time, a future time, or no snapshot at all
//                               not reporting: the sentence below and, when an
//                               age is known, "Last report N minutes ago."
//                               No item status is rendered, it would be a guess.
// source.error present counts as stale and shows the lastGoodAt age.
//
// Safety: every string is escaped, only whitelisted fields are read, only
// https detailUrl values become links, numbers must be finite numbers, and
// odd data never throws. All fixture and test data is invented.

import { esc } from "./render-projects.mjs";

export const FRESH_MS = 5 * 60_000;
export const SILENT_MS = 15 * 60_000;
export const NOT_REPORTING = "Homelab checker not reporting";
const MAX_ITEMS = 200;
const STATUSES = new Set(["up", "degraded", "down", "unknown"]);
const DOT = { up: "up", degraded: "warn", down: "down", unknown: "unk" };

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const pct = (v) => {
  const n = num(v);
  return n === null ? null : Math.min(100, Math.max(0, n));
};
const httpsUrl = (u) => (typeof u === "string" && /^https:\/\//i.test(u) ? u : "");
const text = (v) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

function ageMsOf(iso, now) {
  if (typeof iso !== "string") return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const age = now.getTime() - t;
  return age < 0 ? null : age;
}

function units(ms) {
  const m = Math.floor(ms / 60_000);
  if (m < 60) return [m, "minute"];
  const h = Math.floor(m / 60);
  if (h < 24) return [h, "hour"];
  return [Math.floor(h / 24), "day"];
}

function agoWords(ms) {
  if (ms < 60_000) return "just now";
  const [n, u] = units(ms);
  return `${n} ${u}${n === 1 ? "" : "s"} ago`;
}

function agoShort(ms) {
  if (ms < 60_000) return "now";
  const [n, u] = units(ms);
  return `${n} ${u === "minute" ? "min" : u === "hour" ? "h" : "d"}`;
}

export function homelabState(snapshot, now = new Date()) {
  if (!isObj(snapshot)) return { state: "silent", ageMs: null, lastGoodMs: null };
  const src = isObj(snapshot.source) ? snapshot.source : {};
  const ageMs = ageMsOf(typeof src.fetchedAt === "string" ? src.fetchedAt : snapshot.generatedAt, now);
  const hasError = isObj(src.error);
  const lastGoodMs = hasError ? ageMsOf(src.error.lastGoodAt, now) : null;
  if (ageMs === null || ageMs > SILENT_MS) return { state: "silent", ageMs, lastGoodMs };
  if (hasError || ageMs > FRESH_MS) return { state: "stale", ageMs, lastGoodMs, hasError };
  return { state: "fresh", ageMs, lastGoodMs };
}

function items(v) {
  return Array.isArray(v) ? v.filter(isObj).slice(0, MAX_ITEMS) : [];
}

const statusOf = (it) => (typeof it.status === "string" && STATUSES.has(it.status) ? it.status : "unknown");

function meter(label, value) {
  const p = pct(value);
  if (p === null) return "";
  return (
    `<div class="meter"><span class="sub">${label}</span>` +
    `<span class="bar" aria-hidden="true"><i class="${p >= 90 ? "hot" : ""}" style="width:${Math.round(p)}%"></i></span>` +
    `<span class="hl-num">${Math.round(p)}%</span></div>`
  );
}

function route(it) {
  const from = text(it.from);
  const to = text(it.to);
  if (from && to) return `<div class="hl-route">${esc(from)} <span aria-hidden="true">→</span><span class="hl-sr"> to </span> ${esc(to)}</div>`;
  if (from) return `<div class="hl-route"><span class="sub">from</span> ${esc(from)}</div>`;
  if (to) return `<div class="hl-route"><span class="sub">to</span> ${esc(to)}</div>`;
  return "";
}

function card(it, isConn) {
  const st = statusOf(it);
  const name = text(it.name) || "unnamed";
  const up = pct(it.uptimePct);
  const lat = num(it.latencyMs);
  const nums = [
    up !== null ? `<span class="hl-num">${Number(up.toFixed(2))}% up</span>` : "",
    lat !== null && lat >= 0 ? `<span class="hl-num">${Math.round(lat)} ms</span>` : "",
  ].filter(Boolean);
  const url = httpsUrl(it.detailUrl);
  const detail = text(it.detail);
  const link = url ? `<a class="hl-link" href="${esc(url)}" rel="noopener noreferrer">[details<span class="hl-sr"> for ${esc(name)}</span>]</a>` : "";
  return (
    `<li class="hl hl-${st}"><div class="hl-top"><span class="dot ${DOT[st]}" aria-hidden="true"></span>` +
    `<strong class="hl-name">${esc(name)}</strong><span class="hl-state ${st}">${st}</span></div>` +
    (isConn ? route(it) : "") +
    (detail ? `<div class="hl-detail">${esc(detail)}</div>` : "") +
    (nums.length ? `<div class="hl-nums">${nums.join("")}</div>` : "") +
    meter("CPU", it.cpuPct) +
    meter("MEM", it.memPct) +
    meter("DISK", it.diskPct) +
    (link ? `<div class="hl-links">${link}</div>` : "") +
    `</li>`
  );
}

function group(title, list, isConn) {
  const body = list.length
    ? `<ul class="hl-grid">${list.map((it) => card(it, isConn)).join("")}</ul>`
    : '<p class="hl-none">none reported</p>';
  return `<div class="hl-group"><h4 class="hl-sub">${title}</h4>${body}</div>`;
}

const stat = (b, label, alert) => `<div class="ov-stat${alert ? " alert" : ""}"><b>${b}</b><span>${label}</span></div>`;

function summary(list, label) {
  const upCount = list.filter((it) => statusOf(it) === "up").length;
  const bad = list.some((it) => ["down", "degraded"].includes(statusOf(it)));
  return stat(`${upCount} of ${list.length}`, `${label} up`, bad);
}

function head(state) {
  const tag =
    state === "stale" ? '<span class="hl-flag stale">STALE</span>' : state === "silent" ? '<span class="hl-flag silent">NOT REPORTING</span>' : "";
  return (
    `<header class="projects-section-head"><span class="projects-section-icon glyph" aria-hidden="true">◆</span>` +
    `<div class="hl-head"><h3>Homelab</h3>${tag}</div></header>`
  );
}

export function renderHomelab(snapshot, now = new Date()) {
  const when = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  const s = homelabState(snapshot, when);
  const wrap = (inner) => `<section class="projects-section hl-section hl-state-${s.state}${s.state === "stale" ? " hl-muted" : ""}">${head(s.state)}${inner}</section>`;

  if (s.state === "silent") {
    const last = s.ageMs !== null ? `<p class="hl-age">Last report ${agoWords(s.ageMs)}.</p>` : "";
    return wrap(`<div class="hl-silent" role="status"><p class="hl-silent-msg">${NOT_REPORTING}</p>${last}</div>`);
  }

  const services = items(snapshot.services);
  const devices = items(snapshot.devices);
  const conns = items(snapshot.connections);
  const stale = s.state === "stale";
  const strip =
    `<div class="ov-strip hl-strip">` +
    summary(services, "services") +
    summary(devices, "devices") +
    summary(conns, "connections") +
    stat(agoShort(s.ageMs), "since last check", stale) +
    `</div>`;

  const notes = [`<p class="hl-age">Checked ${agoWords(s.ageMs)}.</p>`];
  if (s.hasError) {
    const msg = text(snapshot.source.error.message);
    notes.push(
      `<p class="hl-age">${s.lastGoodMs !== null ? `Last good data ${agoWords(s.lastGoodMs)}.` : "Last good data time unknown."}${msg ? ` ${esc(msg)}` : ""}</p>`,
    );
  } else if (stale) {
    notes.push('<p class="hl-age">Showing the last data received.</p>');
  }
  return wrap(
    `<div class="hl-notes"${stale ? ' role="status"' : ""}>${notes.join("")}</div>` +
      strip +
      group("Services", services, false) +
      group("Devices", devices, false) +
      group("Connections", conns, true),
  );
}
