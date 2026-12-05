/**
 * DOM and API helpers. All chain-derived text reaches the page through
 * `textContent` or attributes set by `h()` — never through innerHTML — so token
 * names, URIs and other untrusted strings cannot inject markup or script.
 */
import { LABEL_TEXT, type Label, type Severity } from "@qshift/schemas";

/**
 * Two ways to run the same interface:
 *  - served by the QSHIFT API (paths, server-side RPC), or
 *  - as a static site (hash routes; the engine and the RPC reads run in this browser).
 */
export const site = { staticMode: document.documentElement.dataset.mode === "static" };

export function routeHref(path: string): string {
  return site.staticMode ? "#" + path : path;
}
export function currentPath(): string {
  if (!site.staticMode) return location.pathname;
  const hash = location.hash.slice(1);
  return hash.startsWith("/") ? hash : "/";
}
export function shareUrl(path: string): string {
  return site.staticMode ? `${location.origin}${location.pathname}#${path}` : `${location.origin}${path}`;
}

type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, string | number | boolean | null | undefined | ((e: Event) => void)>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (typeof v === "function") el.addEventListener(k.replace(/^on/, ""), v as EventListener);
    else if (k === "class") el.className = String(v);
    // CSSOM assignment, not a style attribute: allowed under the strict style-src policy.
    else if (k === "style") el.style.cssText = String(v);
    else if (k === "href") el.setAttribute("href", safeHref(attrs["data-link"] ? routeHref(String(v)) : String(v)));
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** Only same-origin paths and https links are allowed as hrefs. */
export function safeHref(href: string): string {
  if (href.startsWith("/") && !href.startsWith("//")) return href;
  if (href.startsWith("#")) return href;
  try {
    const u = new URL(href);
    if (u.protocol === "https:") return u.toString();
  } catch {
    /* fall through */
  }
  return "#";
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

const SVG_NS = "http://www.w3.org/2000/svg";
const RING = "M704 352A352 352 0 1 0 352 704L352 584A232 232 0 1 1 584 352Z";
const TAIL = "M784 432A352 352 0 0 1 432 784L432 664A232 232 0 0 0 664 432Z";

/** The QSHIFT mark as inline SVG; colours come from CSS classes .ring / .tail. */
export function mark(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 784 784");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const [cls, d] of [["ring", RING], ["tail", TAIL]] as const) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("class", cls);
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}

const CHIP_CLASS: Record<Label, string> = {
  "classical-authorization-observed": "classical",
  "recovery-registered": "pq",
  "pq-authorization-verified": "pq",
  unknown: "unknown",
  "not-applicable": "na",
  "mixed-dependencies": "mixed",
};

export function labelChip(label: Label): HTMLElement {
  return h("span", { class: `chip ${CHIP_CLASS[label]}` }, mark(), LABEL_TEXT[label]);
}

export type StatusTone = "ok" | "look" | "danger" | "wait" | "unknown";

const STATUS_PATHS: Record<StatusTone, string[]> = {
  // circle + check
  ok: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M7.5 12.4l3 3 6-6.4"],
  // triangle + exclamation mark
  look: ["M12 2.8 22.4 20.6H1.6z", "M12 9.2v5.2", "M12 17.2v.6"],
  // octagon + exclamation mark
  danger: ["M8 2h8l6 6v8l-6 6H8l-6-6V8z", "M12 7v6.4", "M12 16.4v.8"],
  // circle + clock hands
  wait: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M12 6.8V12l3.4 2"],
  // circle + question mark
  unknown: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M9.4 9.3a2.7 2.7 0 1 1 3.9 2.4c-.8.5-1.3 1-1.3 2", "M12 16.8v.6"],
};
export const STATUS_WORD: Record<StatusTone, string> = { ok: "OK", look: "Review", danger: "Risk", wait: "Not yet", unknown: "Unknown" };

/**
 * Status symbol. Meaning is carried three ways — colour, shape and a word — so it
 * never depends on colour alone. The icon itself is decorative; callers put the
 * word (or a sentence) next to it.
 */
export function statusIcon(tone: StatusTone): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", `status-icon ${tone}`);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  STATUS_PATHS[tone].forEach((d, i) => {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    p.setAttribute("class", i === 0 ? "shape" : "glyph");
    svg.append(p);
  });
  return svg;
}

export function severity(s: Severity): HTMLElement {
  const text = { high: "High", attention: "Attention", notice: "Notice", info: "Info" }[s];
  return h("span", { class: `sev ${s}` }, text);
}

export function short(address: string): string {
  return address.length > 14 ? `${address.slice(0, 5)}…${address.slice(-5)}` : address;
}

/** An address rendered in mono with its full value available to assistive tech and on hover. */
export function addr(address: string | null, opts: { link?: string; full?: boolean } = {}): HTMLElement {
  if (address === null) return h("span", { class: "muted" }, "none");
  const text = opts.full ? address : short(address);
  const cls = opts.full ? "mono" : "mono nowrap";
  return opts.link
    ? h("a", { class: cls, href: opts.link, title: address, "aria-label": address }, text)
    : h("span", { class: cls, title: address, "aria-label": address }, text);
}

export function copyButton(value: string, label = "Copy"): HTMLElement {
  const b = h("button", { class: "quiet", type: "button" }, label);
  b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(value);
      b.textContent = "Copied";
    } catch {
      b.textContent = "Copy failed";
    }
    setTimeout(() => (b.textContent = label), 1500);
  });
  return b;
}

export function table(head: (string | { text: string; num?: boolean })[], rows: HTMLTableRowElement[], caption: string, empty: string): HTMLElement {
  if (rows.length === 0) return h("div", { class: "tablewrap" }, h("p", { class: "empty" }, empty));
  return h(
    "div",
    { class: "tablewrap" },
    h(
      "table",
      {},
      h("caption", { class: "sr" }, caption),
      h("thead", {}, h("tr", {}, head.map((c) => (typeof c === "string" ? h("th", { scope: "col" }, c) : h("th", { scope: "col", class: c.num ? "num" : "" }, c.text))))),
      h("tbody", {}, rows),
    ),
  );
}

export function downloadJson(name: string, value: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2) + "\n"], { type: "application/json" }));
  const a = h("a", { download: name });
  a.setAttribute("href", url);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Formats a u64 base-unit string with decimals, without floating point. */
export function units(raw: string, decimals: number): string {
  if (!/^[0-9]+$/.test(raw)) return raw;
  const padded = raw.padStart(decimals + 1, "0");
  const whole = padded.slice(0, padded.length - decimals).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = decimals ? padded.slice(-decimals).replace(/0+$/, "") : "";
  return frac ? `${whole}.${frac}` : whole;
}

// --- API -------------------------------------------------------------------------

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  if (site.staticMode) {
    // No server: the same operations run in this page.
    const local = await import("./local.ts");
    try {
      return (await local.localApi(path, body)) as T;
    } catch (e) {
      const err = e as { code?: unknown; message?: unknown };
      if (typeof err?.code === "string" && typeof err?.message === "string") throw new ApiError(err.code, err.message, 0);
      throw new ApiError("unavailable", "Something went wrong in the page while handling that request.", 0);
    }
  }
  let res: Response;
  try {
    res = await fetch(path, body === undefined ? { headers: { accept: "application/json" } } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError("unavailable", "Could not reach the QSHIFT server. Check your connection and retry.", 0);
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    /* handled below */
  }
  if (!res.ok) {
    const err = (json as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(err?.code ?? "unavailable", err?.message ?? `The server returned HTTP ${res.status}.`, res.status);
  }
  return json as T;
}

const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export function looksLikeAddress(text: string): boolean {
  return ADDRESS_RE.test(text);
}

export function errorBox(e: unknown, retry?: () => void): HTMLElement {
  const known = e instanceof ApiError;
  const title =
    known && e.code === "rate-limited" ? "Too many requests" :
    known && e.code === "unavailable" ? "The data source is unavailable" :
    known && e.code === "invalid-input" ? "That input was not accepted" :
    known && e.code === "unsupported" ? "Not available yet" :
    known && e.code === "not-found" ? "Not found" : "Something went wrong";
  return h(
    "div",
    { class: "callout bad", role: "alert" },
    h("p", {}, h("strong", {}, title + ". "), known ? e.message : "An unexpected error occurred in the page."),
    retry ? h("p", {}, h("button", { type: "button", onclick: retry }, "Retry")) : null,
  );
}
