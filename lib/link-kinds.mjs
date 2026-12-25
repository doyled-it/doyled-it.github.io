// Link kinds for a post's intro. The owner writes plain markdown links; the site
// works out what each target is from its address and shows a matching icon:
//   repo  github.com/...                  GitHub mark
//   post  doyled-it.com/words/<slug>/     pen
//   site  <name>.doyled-it.com            globe
// Anything else (the projects page, other sites) stays a plain link.
//
// A phrase links to its main target. Extra targets for the same phrase are
// written straight after it as chips: `[+](url "name")`. A chip has no words
// of its own, only an icon, so the owner's prose is never changed. `[](url)`
// works the same way.
//
// Icons: GitHub mark from Simple Icons (CC0 1.0), globe and pen-line from
// Lucide (ISC). No dependency: the paths are inlined below.
//
// Rendering modes (passed through the markdown-it env):
//   page   icon, hidden purpose text and a tooltip, for the post page
//   feed   no svg, no class: a readable "(purpose)" after the link, for feed readers
//   plain  chips dropped, links untouched (feed summary, any caller that passes no mode)

const LABEL = { repo: "GitHub repository", post: "post on this blog", site: "live site" };

const SVG = {
  repo: `<svg class="link-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>`,
  post: `<svg class="link-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 21h8"/><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/></svg>`,
  site: `<svg class="link-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>`,
};

const SITE_HOST = "doyled-it.com";

// What a link target is, or null for a plain link.
export function linkKind(href) {
  let url;
  try {
    url = new URL(String(href ?? ""), `https://${SITE_HOST}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "github.com") return "repo";
  if (host === SITE_HOST) return /^\/words\/[^/]+\/?$/.test(url.pathname) ? "post" : null;
  if (host.endsWith(`.${SITE_HOST}`)) return "site";
  return null;
}

const isChipText = (tokens) =>
  tokens.length === 0 || (tokens.length === 1 && tokens[0].type === "text" && tokens[0].content.trim() === "+");

function installRule(md) {
  md.core.ruler.push("link_kinds", (state) => {
    const mode = state.env?.linkKindsMode;
    if (!mode) return;
    for (const block of state.tokens) {
      if (block.type !== "inline" || !block.children) continue;
      block.children = rewrite(state, block.children, mode);
    }
  });
}

function rewrite(state, children, mode) {
  const out = [];
  for (let i = 0; i < children.length; i++) {
    const open = children[i];
    if (open.type !== "link_open") {
      out.push(open);
      continue;
    }
    let close = i + 1;
    for (let depth = 1; close < children.length; close++) {
      if (children[close].type === "link_open") depth++;
      if (children[close].type === "link_close" && --depth === 0) break;
    }
    if (close >= children.length) {
      out.push(open);
      continue;
    }
    const inner = children.slice(i + 1, close);
    const kind = linkKind(open.attrGet("href"));
    const chip = kind !== null && isChipText(inner);
    if (kind === null) {
      out.push(open, ...inner, children[close]);
    } else if (chip && mode === "plain") {
      // dropped: a chip has no text of its own
    } else {
      out.push(...decorate(state, open, inner, children[close], kind, chip, mode));
    }
    i = close;
  }
  return out;
}

function decorate(state, open, inner, close, kind, chip, mode) {
  const name = (open.attrGet("title") ?? "").trim();
  const Token = state.Token;
  const html = (content) => {
    const t = new Token("html_inline", "", 0);
    t.content = content;
    return t;
  };
  const text = (content) => {
    const t = new Token("text", "", 0);
    t.content = content;
    return t;
  };
  const esc = state.md.utils.escapeHtml;
  const what = name ? `${name}, ${LABEL[kind]}` : LABEL[kind];

  if (mode === "plain") return [open, ...inner, close];

  if (mode === "feed") {
    open.attrs = open.attrs.filter(([k]) => k !== "title");
    const paren = name ? ` (${name}, ${LABEL[kind]})` : ` (${LABEL[kind]})`;
    // A chip is written with no space before it; the feed has no CSS to space it, so add one.
    if (chip) return [text(" "), open, text(`${name ? `${name} ` : ""}(${LABEL[kind]})`), close];
    return [open, ...inner, close, text(paren)];
  }

  open.attrSet("class", `link-kind link-kind--${kind}${chip ? " link-kind--chip" : ""}`);
  open.attrSet("title", what);
  const hidden = chip ? html(`<span class="visually-hidden">${esc(what)}</span>`) : html(`<span class="visually-hidden"> (${esc(what)})</span>`);
  return [open, ...(chip ? [] : inner), html(SVG[kind]), hidden, close];
}

const installed = new WeakSet();

// Render `source` with a markdown-it instance and the link-kind rule. `mode`
// defaults to "plain". Other renders on the same instance (post bodies) are
// untouched: the rule only acts when a mode is set.
export function renderWithLinkKinds(md, source, mode = "plain") {
  if (!installed.has(md)) {
    installRule(md);
    installed.add(md);
  }
  return md.render(String(source ?? ""), { linkKindsMode: mode });
}
