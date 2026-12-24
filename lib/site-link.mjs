// The optional "site" link on a project row, shared by the public /projects/
// and private /overview renderers so the rule lives in one place. The collector
// already validates `homepage`; this re-checks it as defense in depth: only a
// string that parses as an https URL with no userinfo is rendered. `esc` is the
// renderer's HTML escaper.

export function safeHomepage(value) {
  if (typeof value !== "string" || value === "") return "";
  let u;
  try {
    u = new URL(value);
  } catch {
    return "";
  }
  if (u.protocol !== "https:" || u.username !== "" || u.password !== "") return "";
  return value;
}

export function siteLink(p, esc) {
  const href = safeHomepage(p?.homepage);
  if (!href) return "";
  return `<a href="${esc(href)}" aria-label="Website for ${esc(p.name)}">[site]</a>`;
}
