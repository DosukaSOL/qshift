/**
 * Tools that work on reports already made in this tab: Compare, Blast Radius and Lab.
 * They read public data through the same scan path as Check, keep everything in the
 * tab, and cannot sign or send anything.
 */
import type { ClusterId, EvidenceManifest } from "@qshift/schemas";
import { PERMISSION_TEXT, blastRadius, controlPaths, diffControl, evaluateScenario, observeControl, type Constraint, type ControlChange, type ControlObservation, type ControlPath, type Scenario } from "@qshift/core";
import { api, clear, errorBox, h, looksLikeAddress, short, statusIcon, table } from "./dom.ts";
import { plainSummary, type Tone } from "./plain.ts";
import type { Ctx } from "./views.ts";

interface ScanResponse { manifest: EvidenceManifest }

/** Every report made in this tab, newest per network and address. Never uploaded. */
const corpus = new Map<string, EvidenceManifest>();
export function noteReport(m: EvidenceManifest): void {
  corpus.set(`${m.report.cluster}:${m.report.target}`, m);
  while (corpus.size > 60) corpus.delete(corpus.keys().next().value!);
}
const corpusFor = (cluster: ClusterId): EvidenceManifest[] => [...corpus.values()].filter((m) => m.report.cluster === cluster);

async function scanInto(cluster: ClusterId, address: string, refresh = false): Promise<EvidenceManifest> {
  const res = await api<ScanResponse>("/v1/scans", { cluster, address, ...(refresh ? { refresh: true } : {}) });
  noteReport(res.manifest);
  return res.manifest;
}

function parseAddresses(text: string, max: number): { ok: string[]; bad: string[] } {
  const parts = [...new Set(text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean))];
  return { ok: parts.filter(looksLikeAddress).slice(0, max), bad: parts.filter((p) => !looksLikeAddress(p)) };
}

const constraintText = (c: Constraint): string =>
  c.kind === "single-signer" ? "one key"
    : c.kind === "threshold" ? `${c.m}-of-${c.n} multisig`
    : c.kind === "program" ? "a program (not analysed)"
    : "not resolved";

const page = (title: string, lede: string, ...rest: (HTMLElement | null)[]) =>
  h("div", { class: "page" }, h("p", { class: "small" }, h("a", { href: "/advanced", "data-link": true }, "← All tools")), h("h1", { style: "font-size:30px;margin-top:6px" }, title), h("p", { class: "lede muted", style: "margin:10px 0 20px;max-width:70ch" }, lede), ...rest);

const cellStatus = (tone: Tone, word: string, detail?: string) => h("td", {}, h("span", { class: "cellstat" }, statusIcon(tone), h("strong", {}, word)), detail ? h("div", { class: "small muted" }, detail) : null);

// --- Compare --------------------------------------------------------------------------

export function compareView(ctx: Ctx, cluster: ClusterId | null, list: string | null): HTMLElement {
  const net = cluster ?? ctx.cluster;
  const area = h("textarea", { id: "compare-in", rows: "3", class: "addr", placeholder: "Paste 2 to 5 token addresses, one per line", spellcheck: "false", autocomplete: "off" }) as HTMLTextAreaElement;
  if (list) area.value = list.split(",").join("\n");
  const out = h("div", { "aria-live": "polite", style: "margin-top:20px" });

  const run = async () => {
    const { ok, bad } = parseAddresses(area.value, 5);
    clear(out);
    if (bad.length) return void out.append(h("p", { class: "callout warn", role: "alert" }, `Not a Solana address: ${bad.slice(0, 3).join(", ")}. Compare works on token addresses, not names or tickers.`));
    if (ok.length < 2) return void out.append(h("p", { class: "callout warn", role: "alert" }, "Paste at least two token addresses."));
    out.append(h("p", { class: "loading", role: "status" }, `Checking ${ok.length} tokens on ${net}…`));
    const results: (EvidenceManifest | Error)[] = new Array(ok.length);
    let next = 0;
    const worker = async () => {
      for (;;) {
        const i = next++;
        if (i >= ok.length) return;
        try {
          results[i] = await scanInto(net, ok[i]!);
        } catch (e) {
          results[i] = e instanceof Error ? e : new Error("could not be read");
        }
      }
    };
    await Promise.all([worker(), worker()]);
    if (!out.isConnected) return;
    clear(out);

    const cols = results.map((r, i) => {
      if (r instanceof Error) return { address: ok[i]!, manifest: null, plain: null, paths: [] as ControlPath[] };
      const plain = plainSummary(r.report, false);
      return { address: ok[i]!, manifest: r, plain: plain.kind === "Token" ? plain : null, paths: controlPaths(r) };
    });
    const unread = (c: (typeof cols)[number]) => (c.manifest === null ? cellStatus("unknown", "Unknown", "Couldn’t be read. Try again.") : cellStatus("unknown", "Not a token", "This address isn’t a token QSHIFT can read."));
    const answerRow = (label: string, pick: RegExp) =>
      h("tr", {}, h("th", { scope: "row" }, label), cols.map((c) => {
        const a = c.plain?.answers.find((x) => pick.test(x.question));
        return a ? cellStatus(a.tone, a.answer, a.detail) : unread(c);
      }));
    const mintControl = h("tr", {}, h("th", { scope: "row" }, "Who can create more"), cols.map((c) => {
      if (!c.plain) return unread(c);
      const p = c.paths.find((x) => x.permission === "can-mint" && x.asset === c.address);
      if (!p) return cellStatus("ok", "Nobody", "The mint authority is revoked.");
      return cellStatus(p.constraint.kind === "program" || p.constraint.kind === "unresolved" ? "unknown" : "look", constraintText(p.constraint), short(p.controller));
    }));
    const others = h("tr", {}, h("th", { scope: "row" }, "Other things worth knowing"), cols.map((c) => {
      if (!c.plain) return unread(c);
      const extra = c.plain.notes.filter((n) => !/can be created|can be frozen|move or burn/i.test(n.title));
      return extra.length ? h("td", {}, h("ul", { class: "tight" }, extra.slice(0, 4).map((n) => h("li", {}, n.title)))) : cellStatus("ok", "Nothing found");
    }));
    const coverage = h("tr", {}, h("th", { scope: "row" }, "How much was read"), cols.map((c) => {
      if (!c.manifest) return unread(c);
      const cov = c.manifest.report.coverage;
      return cov.complete ? cellStatus("ok", "Everything in scope", `${cov.nodesFetched} accounts`) : cellStatus("unknown", "Partly", `${cov.nodesFetched} accounts read; some parts could not be read or interpreted`);
    }));
    const when = h("tr", {}, h("th", { scope: "row" }, "Read at"), cols.map((c) => h("td", { class: "small muted" }, c.manifest ? `${new Date(c.manifest.createdAt).toLocaleString()} · slot ${c.manifest.bundle.slotMax ?? "?"}` : "—")));

    out.append(
      h("div", { class: "tablewrap" }, h("table", { class: "compare" },
        h("caption", { class: "sr" }, "Tokens compared on who controls them"),
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, ""), cols.map((c) => h("th", { scope: "col" }, h("a", { class: "mono", href: `/scan/${net}/${c.address}`, "data-link": true, title: c.address }, short(c.address)))))),
        h("tbody", {}, answerRow("Can more be created?", /more be created/), mintControl, answerRow("Can balances be frozen?", /frozen/), answerRow("Can someone take holders’ tokens?", /take holders/), others, coverage, when))),
      h("p", { class: "small muted", style: "margin-top:12px" }, `Same rules for every column (ruleset ${ctx.caps.engine.ruleset}), network ${net}. “Unknown” means not read, never “fine”. This compares who controls each token. It is not a ranking, a score or investment advice.`),
    );
  };

  const form = h("form", { class: "field", onsubmit: (e: Event) => {
    e.preventDefault();
    const { ok, bad } = parseAddresses(area.value, 5);
    const target = ok.join(",");
    // Invalid input is explained in place; a valid list gets a shareable address.
    if (bad.length || ok.length < 2 || target === list) void run();
    else ctx.go(`/compare/${net}/${target}`);
  } },
    h("label", { for: "compare-in" }, "Token addresses"), area,
    h("div", { style: "margin-top:10px" }, h("button", { type: "submit", class: "primary" }, "Compare")));
  if (list) void run();
  return page("Compare tokens", "Put two to five tokens side by side: who can create more, freeze balances or move holders’ tokens. Addresses only; names and tickers can be copied by anyone.", form, out);
}

// --- Blast Radius ---------------------------------------------------------------------

export function blastView(ctx: Ctx, cluster: ClusterId | null, address: string | null): HTMLElement {
  const net = cluster ?? ctx.cluster;
  const input = h("input", { type: "text", id: "blast-in", class: "addr", placeholder: "Address of a key, multisig member or authority", spellcheck: "false", autocomplete: "off", value: address ?? "" }) as HTMLInputElement;
  const more = h("textarea", { id: "blast-more", rows: "2", class: "addr", placeholder: "Optional: token or program addresses to add to the search, one per line (up to 10)", spellcheck: "false" }) as HTMLTextAreaElement;
  const out = h("div", { "aria-live": "polite", style: "margin-top:20px" });

  const render = () => {
    clear(out);
    if (!address) return;
    const reports = corpusFor(net);
    const r = blastRadius(reports, address, net);
    const pathRow = (p: ControlPath, how: string, tone: Tone) =>
      h("tr", {}, h("td", {}, h("span", { class: "cellstat" }, statusIcon(tone), h("strong", {}, how))), h("td", {}, `Can ${PERMISSION_TEXT[p.permission]}`, h("div", { class: "small muted" }, p.role)), h("td", {}, h("a", { class: "mono", href: `/scan/${net}/${p.source.target}`, "data-link": true, title: p.asset }, short(p.asset)), h("div", { class: "small muted" }, p.assetDescription)));
    const rows = [
      ...r.alone.map((p) => pathRow(p, "Alone", p.permission === "owns-account" ? "ok" : "look")),
      ...r.asMember.map((x) => pathRow(x.path, x.sufficientAlone ? `Alone (1 of ${x.n})` : `Only with others (${x.m} of ${x.n})`, x.sufficientAlone ? "look" : "wait")),
    ];
    out.append(
      h("h2", { style: "font-size:20px;margin-bottom:10px" }, rows.length ? `What ${short(address)} controls in the ${r.corpus.reports} report${r.corpus.reports === 1 ? "" : "s"} searched` : `Nothing found for ${short(address)} in the ${r.corpus.reports} report${r.corpus.reports === 1 ? "" : "s"} searched`),
      table(["How", "Power", "Over"], rows, "Powers this address holds", r.corpus.reports === 0 ? "No reports to search yet. Check some tokens first, or add addresses above." : "This address holds no modelled power in the reports searched. That is not proof it holds none elsewhere."),
      h("div", { class: "callout", style: "margin-top:14px" }, h("strong", {}, "What was searched. "), r.corpus.reports === 0 ? "Nothing yet." : `${r.corpus.reports} report(s) made in this tab on ${net}${r.corpus.slotMin !== null ? `, slots ${r.corpus.slotMin}–${r.corpus.slotMax}` : ""}${r.corpus.incompleteReports ? `; ${r.corpus.incompleteReports} of them incomplete` : ""}.`, h("ul", { class: "tight", style: "margin-top:6px" }, r.limits.map((l) => h("li", {}, l)))),
    );
  };

  const run = async () => {
    const value = input.value.trim();
    if (!looksLikeAddress(value)) {
      clear(out);
      return void out.append(h("p", { class: "callout warn", role: "alert" }, "Enter a Solana address."));
    }
    const extra = parseAddresses(more.value, 10).ok;
    if (extra.length) {
      clear(out);
      out.append(h("p", { class: "loading", role: "status" }, `Reading ${extra.length} address(es)…`));
      for (const a of extra) {
        try {
          await scanInto(net, a);
        } catch {
          /* an address that cannot be read adds nothing to the search; the count shown is of reports actually made */
        }
      }
      more.value = "";
    }
    if (value === address) render();
    else ctx.go(`/blast/${net}/${value}`);
  };

  const form = h("form", { class: "field", onsubmit: (e: Event) => { e.preventDefault(); void run(); } },
    h("label", { for: "blast-in" }, "Address to look up"), input,
    h("label", { for: "blast-more", style: "margin-top:12px" }, "Where to look"), more,
    h("p", { class: "hint" }, `Searches the reports made in this tab (${corpusFor(net).length} so far on ${net}) plus any addresses you add here. It is not a search of all of Solana.`),
    h("div", { style: "margin-top:10px" }, h("button", { type: "submit", class: "primary" }, "Look up")));
  if (address) render();
  return page("Blast radius", "If one key were lost or stolen, what could it do? Enter an address to see every power it holds in the tokens and programs you have checked: alone, or only together with other signers.", form, out);
}

// --- Lab ------------------------------------------------------------------------------

export function labView(ctx: Ctx, cluster: ClusterId | null, address: string | null): HTMLElement {
  const net = cluster ?? ctx.cluster;
  const input = h("input", { type: "text", id: "lab-in", class: "addr", placeholder: "Token, program or wallet address", spellcheck: "false", autocomplete: "off", value: address ?? "" }) as HTMLInputElement;
  const body = h("div", { "aria-live": "polite", style: "margin-top:20px" });
  const form = h("form", { class: "field", onsubmit: (e: Event) => { e.preventDefault(); const v = input.value.trim(); if (looksLikeAddress(v)) ctx.go(`/lab/${net}/${v}`); } },
    h("label", { for: "lab-in" }, "Address to test"), h("div", { class: "search" }, input, h("button", { type: "submit", class: "primary" }, "Load")));

  const show = (m: EvidenceManifest) => {
    clear(body);
    const paths = controlPaths(m);
    if (paths.length === 0) return void body.append(h("p", { class: "callout" }, "No powers were found on this address, so there is nothing to test. ", h("a", { href: `/scan/${net}/${m.report.target}`, "data-link": true }, "Open its report")));
    const signers = [...new Set(paths.flatMap((p) => (p.constraint.kind === "threshold" ? p.constraint.signers : p.constraint.kind === "single-signer" ? [p.controller] : [])))].sort();
    const multisigs = [...new Set(paths.filter((p) => p.constraint.kind === "threshold").map((p) => p.controller))];
    const kind = h("select", { id: "lab-kind" },
      h("option", { value: "classical-signatures-broken" }, "Every ordinary signing key is broken (the quantum what-if)"),
      h("option", { value: "signers-compromised" }, "Specific keys are stolen"),
      h("option", { value: "role-revoked" }, "A role is given up"),
      multisigs.length ? h("option", { value: "threshold-changed" }, "A multisig needs a different number of signers") : null) as HTMLSelectElement;
    const params = h("div", { style: "margin-top:12px" });
    const result = h("div", { style: "margin-top:18px" });
    const checks = signers.map((s) => h("label", { class: "check" }, h("input", { type: "checkbox", value: s }), h("span", { class: "mono" }, short(s))));
    const pathPick = h("select", { id: "lab-path" }, paths.map((p) => h("option", { value: p.id }, `${p.role} on ${short(p.asset)}`))) as HTMLSelectElement;
    const msPick = h("select", { id: "lab-ms" }, multisigs.map((x) => h("option", { value: x }, short(x)))) as HTMLSelectElement;
    const mPick = h("input", { type: "number", id: "lab-m", min: "1", max: "11", value: "1", style: "width:90px" }) as HTMLInputElement;

    const evaluate = () => {
      let scenario: Scenario;
      if (kind.value === "signers-compromised") scenario = { kind: "signers-compromised", signers: checks.map((c) => c.querySelector("input")!).filter((i) => i.checked).map((i) => i.value) };
      else if (kind.value === "role-revoked") scenario = { kind: "role-revoked", pathId: pathPick.value };
      else if (kind.value === "threshold-changed") scenario = { kind: "threshold-changed", multisig: msPick.value, m: Number(mPick.value) };
      else scenario = { kind: "classical-signatures-broken" };
      const r = evaluateScenario(m, scenario);
      const tone: Record<string, Tone> = { yes: "danger", no: "ok", unknown: "unknown", removed: "wait" };
      const word: Record<string, string> = { yes: "Yes", no: "No", unknown: "Unknown", removed: "Role removed" };
      clear(result);
      result.append(
        h("p", { class: "callout warn", role: "status" }, h("strong", {}, "Simulated. "), "This is a what-if on top of the report, not something observed on chain. Nothing was changed or sent."),
        table(["Power", "Held by", "Could an attacker use it?"], r.paths.map((x) => h("tr", {}, h("td", {}, `Can ${PERMISSION_TEXT[x.path.permission]}`, h("div", { class: "small muted" }, `${x.path.role} · ${short(x.path.asset)}`)), h("td", {}, constraintText(x.path.constraint), h("div", { class: "small muted mono" }, short(x.path.controller))), cellStatus(tone[x.attackerCanExercise]!, word[x.attackerCanExercise]!, x.reason))), "Scenario result", "No powers."),
        h("ul", { class: "tight small muted", style: "margin-top:12px" }, r.notes.map((n) => h("li", {}, n))),
        h("p", { class: "small", style: "margin-top:10px" }, h("a", { href: `/scan/${net}/${m.report.target}`, "data-link": true }, "Open the observed report")),
      );
    };
    const syncParams = () => {
      clear(params);
      if (kind.value === "signers-compromised") params.append(h("p", { class: "small muted" }, "Which keys?"), ...checks);
      else if (kind.value === "role-revoked") params.append(h("label", { for: "lab-path", class: "small muted" }, "Which role? "), pathPick);
      else if (kind.value === "threshold-changed") params.append(h("label", { for: "lab-ms", class: "small muted" }, "Multisig "), msPick, h("label", { for: "lab-m", class: "small muted", style: "margin-left:12px" }, "Signers required "), mPick);
      clear(result);
    };
    kind.addEventListener("change", syncParams);
    body.append(
      h("div", { class: "field" }, h("label", { for: "lab-kind" }, `What if… (${paths.length} power${paths.length === 1 ? "" : "s"} found on ${short(m.report.target)})`), kind, params,
        h("div", { style: "margin-top:12px" }, h("button", { type: "button", class: "primary", onclick: evaluate }, "Run what-if"))),
      result);
    syncParams();
  };

  if (address) {
    body.append(h("p", { class: "loading", role: "status" }, "Reading the address…"));
    scanInto(net, address).then((m) => body.isConnected && show(m), (e) => { clear(body); body.append(errorBox(e)); });
  }
  return page("Lab", "Ask “what if?” about the keys behind a token or program: a stolen key, a multisig that changes, or the day ordinary signatures can be broken. Answers are simulations, kept apart from what was actually observed.", form, body);
}

// --- Watch (this browser only) ----------------------------------------------------------

interface WatchItem {
  cluster: ClusterId;
  address: string;
  label: string;
  addedAt: string;
  /** Last successful read. A failed read never replaces it. */
  baseline: ControlObservation | null;
  /** The most recent set of changes found, kept until the next change. */
  lastChange: { foundAt: string; since: string; changes: ControlChange[] } | null;
}
const WATCH_KEY = "qshift.watch.v1";
const WATCH_MAX = 25;
let memoryWatch: WatchItem[] | null = null;

function loadWatch(): { items: WatchItem[]; persistent: boolean } {
  if (memoryWatch) return { items: memoryWatch, persistent: false };
  try {
    const raw = localStorage.getItem(WATCH_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    const items = Array.isArray(parsed) ? (parsed as WatchItem[]).filter((i) => i && typeof i.address === "string" && looksLikeAddress(i.address) && typeof i.cluster === "string").slice(0, WATCH_MAX) : [];
    return { items, persistent: true };
  } catch {
    memoryWatch = [];
    return { items: memoryWatch, persistent: false };
  }
}
function saveWatch(items: WatchItem[]): boolean {
  try {
    if (items.length === 0) localStorage.removeItem(WATCH_KEY);
    else localStorage.setItem(WATCH_KEY, JSON.stringify(items));
    return true;
  } catch {
    memoryWatch = items;
    return false;
  }
}

const who = (x: { controller: string; constraint: Constraint } | null): string => (x ? `${constraintText(x.constraint)} (${short(x.controller)})` : "nobody");
const changeText = (c: ControlChange): string =>
  c.kind === "added" ? `New power: ${who(c.after)} can now ${PERMISSION_TEXT[c.permission]}.`
    : c.kind === "removed" ? `Removed: nobody can ${PERMISSION_TEXT[c.permission]} any more (was ${who(c.before)}).`
    : `Changed hands: the power to ${PERMISSION_TEXT[c.permission]} moved from ${who(c.before)} to ${who(c.after)}.`;

export function watchView(ctx: Ctx): HTMLElement {
  const net = ctx.cluster;
  const input = h("input", { type: "text", id: "watch-in", class: "addr", placeholder: "Token, program or wallet address", spellcheck: "false", autocomplete: "off" }) as HTMLInputElement;
  const label = h("input", { type: "text", id: "watch-label", placeholder: "Your own note (optional)", maxlength: "40", autocomplete: "off" }) as HTMLInputElement;
  const msg = h("p", { class: "hint", role: "status" });
  const list = h("div", { style: "margin-top:20px" });
  const results = new Map<string, { tone: Tone; word: string; detail: string }>();
  const key = (i: WatchItem) => `${i.cluster}:${i.address}`;

  const draw = () => {
    const { items, persistent } = loadWatch();
    clear(list);
    if (items.length === 0) return void list.append(h("p", { class: "empty" }, "Nothing is being watched. Add an address above."));
    list.append(
      h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px" },
        h("button", { type: "button", class: "primary", onclick: () => void checkAll() }, "Check all now"),
        h("button", { type: "button", onclick: () => { saveWatch([]); memoryWatch = null; results.clear(); draw(); } }, "Delete the whole list")),
      h("ul", { class: "notes" }, items.map((i) => {
        const r = results.get(key(i));
        const tone: Tone = r?.tone ?? (i.baseline ? "wait" : "unknown");
        return h("li", { class: tone }, statusIcon(tone),
          h("div", {},
            h("strong", {}, r?.word ?? (i.baseline ? `Last checked ${new Date(i.baseline.observedAt).toLocaleString()}` : "Not checked yet")),
            h("p", {}, h("span", { class: "mono" }, short(i.address)), ` · ${i.cluster}`, i.label ? ` · ${i.label}` : ""),
            r?.detail ? h("p", {}, r.detail) : null,
            i.lastChange ? h("div", { class: "small", style: "margin-top:6px" }, h("strong", {}, `Changes found ${new Date(i.lastChange.foundAt).toLocaleString()} (since ${new Date(i.lastChange.since).toLocaleString()}):`), h("ul", { class: "tight" }, i.lastChange.changes.map((c) => h("li", {}, changeText(c), " ", h("span", { class: "muted mono" }, short(c.asset)))))) : null),
          h("div", { style: "display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end" },
            h("a", { class: "btn", href: `/scan/${i.cluster}/${i.address}`, "data-link": true }, "Open"),
            h("button", { type: "button", "aria-label": `Stop watching ${short(i.address)}`, onclick: () => { saveWatch(loadWatch().items.filter((x) => key(x) !== key(i))); results.delete(key(i)); draw(); } }, "Remove")));
      })),
      h("p", { class: "small muted" }, persistent ? "Saved in this browser only. Nothing is sent to QSHIFT." : "This browser doesn’t allow saving, so the list lasts until you close the tab."),
    );
  };

  const checkAll = async () => {
    const { items } = loadWatch();
    for (const i of items) results.set(key(i), { tone: "wait", word: "Checking…", detail: "" });
    draw();
    let next = 0;
    const worker = async () => {
      for (;;) {
        const i = items[next++];
        if (!i) return;
        try {
          const m = await scanInto(i.cluster, i.address, true);
          if (m.report.targetKind === "not-retrieved") throw new Error("not retrieved");
          const now = observeControl(m);
          if (!i.baseline) {
            i.baseline = now;
            results.set(key(i), { tone: "ok", word: "First check saved", detail: `${now.paths.length} power(s) recorded. Changes will show the next time you check.` });
          } else {
            const d = diffControl(i.baseline, now);
            if (d.changes.length) {
              i.lastChange = { foundAt: now.observedAt, since: i.baseline.observedAt, changes: d.changes };
              results.set(key(i), { tone: "look", word: d.changes.length === 1 ? "1 change in who controls this" : `${d.changes.length} changes in who controls this`, detail: d.caveats[0] && !now.coverageComplete ? d.caveats[0] : "" });
            } else results.set(key(i), { tone: "ok", word: "No change in who controls this", detail: `Compared with ${new Date(i.baseline.observedAt).toLocaleString()}.` });
            i.baseline = now;
          }
        } catch {
          // A failed read is not a change and never replaces the saved observation.
          results.set(key(i), { tone: "unknown", word: "Couldn’t check", detail: "The data source didn’t answer. Nothing was compared; the saved observation is kept." });
        }
        saveWatch(items);
        if (list.isConnected) draw();
      }
    };
    await Promise.all([worker(), worker()]);
  };

  const form = h("form", { class: "field", onsubmit: (e: Event) => {
    e.preventDefault();
    const address = input.value.trim();
    const { items } = loadWatch();
    if (!looksLikeAddress(address)) return void (msg.textContent = "Enter a Solana address, not a name or ticker.");
    if (items.some((i) => i.address === address && i.cluster === net)) return void (msg.textContent = "That address is already on the list.");
    if (items.length >= WATCH_MAX) return void (msg.textContent = `The list holds up to ${WATCH_MAX} addresses.`);
    items.push({ cluster: net, address, label: label.value.trim().slice(0, 40), addedAt: new Date().toISOString(), baseline: null, lastChange: null });
    saveWatch(items);
    input.value = "";
    label.value = "";
    msg.textContent = "";
    void checkAll();
  } },
    h("label", { for: "watch-in" }, `Address to watch on ${net}`),
    h("div", { class: "search" }, input, h("button", { type: "submit", class: "primary" }, "Watch")),
    h("label", { for: "watch-label", class: "sr" }, "Your own note"), h("div", { style: "margin-top:8px" }, label), msg);

  draw();
  if (loadWatch().items.length) void checkAll();
  return page("Watch", "Keep a list of tokens, programs or wallets and see whether who controls them has changed since you last looked.",
    h("p", { class: "callout", style: "margin-bottom:18px" }, h("strong", {}, "Checks happen only when you open this page. "), "There are no background alerts or notifications: those need a hosted service, which does not exist yet."),
    form, list);
}
