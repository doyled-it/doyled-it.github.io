// Path normalisation for the /overview gate. The gate must catch every spelling
// of the path that Cloudflare's static assets could still map to a file under
// /overview, so this errs toward over-matching: percent-decoding (repeated),
// case folding, backslashes, repeated slashes, "." and ".." segments, trailing
// dots and spaces on a segment, NUL and control characters are all folded away
// before the prefix test. An over-matched path only gets a plain 404.

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    // Malformed escape: decode what can be decoded, leave the rest as is.
    return s.replace(/%([0-9a-fA-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
  }
}

export function normalizePath(pathname) {
  let p = String(pathname ?? "");
  for (let i = 0; i < 5; i++) {
    const d = safeDecode(p);
    if (d === p) break;
    p = d;
  }
  p = p.normalize("NFKC").toLowerCase();
  // eslint-disable-next-line no-control-regex
  p = p.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\\/g, "/");
  const out = [];
  for (const raw of p.split("/")) {
    const seg = raw.replace(/[. ]+$/, (m) => (raw === m && /^\.+$/.test(m) ? m : ""));
    if (seg === "" || seg === ".") continue;
    if (seg === ".." || /^\.+$/.test(seg)) {
      if (seg === "..") out.pop();
      continue;
    }
    out.push(seg);
  }
  return "/" + out.join("/");
}

// True for /overview, anything under it, and spellings like /overview.html.
export function isOverviewPath(url) {
  let pathname;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = String(url);
  }
  return /^\/overview(?![a-z0-9_-])/.test(normalizePath(pathname));
}

// True only for the page itself: /overview or /overview/ (any spelling).
export function isOverviewPage(url) {
  let pathname;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = String(url);
  }
  return normalizePath(pathname) === "/overview";
}
