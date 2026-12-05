/**
 * Views. Each returns a DOM node for the router to mount. Nothing here connects a
 * wallet or requests a signature; the only network calls go to this origin's
 * read-only API.
 */
import type {
  ClusterCapability,
  ClusterId,
  EvidenceManifest,
  Finding,
  LiveDiff,
  MigrationPlan,
  PulseMetric,
  ScanReport,
  VerificationResult,
} from "@qshift/schemas";
import { STATUS_WORD, addr, api, clear, copyButton, downloadJson, errorBox, h, labelChip, looksLikeAddress, severity, shareUrl, short, site, statusIcon, table, units } from "./dom.ts";
import { REPO_URL, exampleLinks, faq } from "./info.ts";
import { plainSummary } from "./plain.ts";
import { noteReport } from "./tools.ts";

export interface Source { id: string; title: string; publisher: string; url: string; published: string | null; verification: string }
export interface Milestone { date: string; kind: "done" | "target"; title: string; who: string | null; sourceIds: string[]; note: string | null }
export interface Capabilities {
  manifestVersion: string;
  engine: { version: string; ruleset: string };
  clustersConfigured: string[];
  fixtureMode: boolean;
  fixtureDirectory: { label: string; address: string; description: string }[];
  capabilities: ClusterCapability[];
  sources: Source[];
  milestones: Milestone[];
  independence: string;
}
export interface Ctx {
  caps: Capabilities;
  cluster: ClusterId;
  go(path: string): void;
}
interface ScanResponse { reportId: string; freshness: { createdAt: string; servedFromCache: boolean; fixtureData: boolean; commitment: string; sources?: string[] }; manifest: EvidenceManifest }

const FEATURE_NAMES: Record<string, string> = {
  recoveryKeyRegistry: "Recovery-key registry",
  pqSpendAuthorization: "Post-quantum transaction signing",
  ed25519Pokos: "Ed25519 ownership proof (PoKoS)",
  transactionV1: "Transaction v1 format",
  keccakP1600Syscall: "Keccak-p[1600] syscall",
  quantumglowConsensus: "Quantumglow consensus",
};
const STATE_TEXT: Record<string, string> = {
  "activated-verified": "Activated, verified",
  specified: "Specified",
  proposal: "Proposal",
  experimental: "Experimental",
  announced: "Announced",
  "design-published": "Design published",
  unknown: "Unknown",
};

function explorer(address: string, cluster: ClusterId): string | undefined {
  if (cluster === "localnet") return undefined;
  return `https://explorer.solana.com/address/${address}${cluster === "mainnet-beta" ? "" : `?cluster=${cluster}`}`;
}

function page(...children: (Node | null)[]): HTMLElement {
  return h("div", { class: "page" }, ...children);
}

function block(title: string, count: string | null, ...children: (Node | null)[]): HTMLElement {
  return h("section", { class: "block" }, h("h2", {}, title, count ? h("span", { class: "count" }, count) : null), ...children);
}

function sourceLinks(ctx: Ctx, ids: string[]): HTMLElement {
  const items = ids.map((id) => ctx.caps.sources.find((s) => s.id === id)).filter((s): s is Source => !!s);
  return h("span", { class: "small muted" }, items.length ? "Source: " : "", items.flatMap((s, i) => [i ? ", " : "", h("a", { href: s.url, rel: "noopener noreferrer", target: "_blank" }, s.publisher)]));
}

export function searchForm(ctx: Ctx, opts: { base?: string; placeholder?: string; button?: string; value?: string } = {}): HTMLElement {
  const input = h("input", { type: "text", class: "addr", name: "q", autocomplete: "off", spellcheck: "false", autocapitalize: "off", placeholder: opts.placeholder ?? "Paste a Solana wallet or token address", "aria-label": "Solana address", value: opts.value ?? "" });
  const problem = h("p", { class: "hint", role: "alert" });
  const form = h("form", { class: "search", role: "search", novalidate: true }, input, h("button", { class: "primary", type: "submit" }, opts.button ?? "Check"));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const value = input.value.trim();
    if (!looksLikeAddress(value)) {
      problem.textContent = "That doesn’t look like a Solana address. Paste the long string of letters and numbers (32–44 characters). Names and tickers don’t work here, because anyone can copy a name.";
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    ctx.go(`${opts.base ?? "/scan"}/${ctx.cluster}/${value}`);
  });
  return h("div", {}, form, problem);
}

function capabilityTable(ctx: Ctx, cap: ClusterCapability): HTMLElement {
  const rows = Object.entries(cap.features).map(([key, f]) =>
    h("tr", {}, h("td", {}, h("strong", {}, FEATURE_NAMES[key] ?? key)), h("td", {}, h("span", { class: `state ${f.state === "activated-verified" ? "ok" : ""}` }, STATE_TEXT[f.state] ?? f.state)), h("td", {}, f.summary, h("span", { class: "sub" }, sourceLinks(ctx, f.sourceIds)))),
  );
  return table(["Capability", "State", "What that means"], rows, `Protocol capabilities on ${cap.cluster}`, "No capability data.");
}

// --- Home -----------------------------------------------------------------------------

export function homeView(ctx: Ctx): HTMLElement {
  const fact = (tone: "ok" | "wait", title: string, text: string) => h("li", {}, statusIcon(tone), h("div", {}, h("strong", {}, title), h("p", {}, text)));
  return page(
    h("div", { class: "hero" },
      h("h1", {}, "Is your Solana wallet ready for quantum computers?"),
      h("p", { class: "lede" }, "Paste a wallet or token address and get a plain answer in seconds: is anything wrong, do you need to migrate, and what to do. Free. No wallet connection. Nothing to sign."),
      searchForm(ctx),
      exampleLinks(ctx),
      ctx.caps.fixtureMode ? h("p", { class: "hint" }, "Fixture mode is on. Choose the localnet network and open a synthetic example under Check.") : null,
    ),
    h("section", { class: "block" }, h("h2", {}, "The short version, today"),
      h("ul", { class: "facts" },
        fact("ok", "You don’t need to do anything right now", "That is the Solana Foundation’s own guidance. Nobody needs to move funds."),
        fact("wait", "Wallet protection is planned for early 2027", "Solana plans a way to add a quantum-proof backup key to your existing wallet. It isn’t live yet."),
        fact("wait", "The network itself upgrades by the end of 2027", "That part happens behind the scenes. You won’t have to do anything for it.")),
      h("p", { class: "small muted", style: "margin-top:10px" }, h("a", { href: "/pulse", "data-link": true }, "See the timeline and sources"), " · These are plans stated by Solana’s developers, not promises.")),
    block("How it works", null, h("ol", { class: "steps" },
      h("li", {}, h("h3", {}, "Paste an address"), h("p", { class: "muted small" }, "Your wallet’s public address, or a token’s. Never your seed phrase.")),
      h("li", {}, h("h3", {}, "Get a plain answer"), h("p", { class: "muted small" }, "A green check, an amber warning or a red alert, with one sentence on what it means and what to do.")),
      h("li", {}, h("h3", {}, "Dig deeper if you want"), h("p", { class: "muted small" }, "Every answer has its evidence underneath, for people who like to check.")))),
    block("Common questions", null, faq(ctx), h("p", { style: "margin-top:12px" }, h("a", { href: "/learn", "data-link": true }, "Read the plain-language guide"), " · ", h("a", { href: "/advanced", "data-link": true }, "Advanced tools"), " · ", h("a", { href: REPO_URL, rel: "noopener noreferrer", target: "_blank" }, "Source code"))),
    site.staticMode ? h("p", { class: "small muted", style: "margin-top:18px" }, "QSHIFT runs entirely in your browser: no account, no install, no server in between. ", h("a", { href: "/data-source", "data-link": true }, "Where the data comes from")) : null,
  );
}

// --- Scan ------------------------------------------------------------------------------

function dependencyTree(report: ScanReport, cluster: ClusterId): HTMLElement {
  const children = new Map<string, { to: string; role: string }[]>();
  const placed = new Set<string>([report.target]);
  // Breadth-first so each account appears once, under its shortest path.
  const queue = [report.target];
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i]!;
    for (const e of report.edges) {
      const other = e.from === at ? e.to : e.to === at ? e.from : null;
      if (other === null || placed.has(other)) continue;
      placed.add(other);
      if (!children.has(at)) children.set(at, []);
      children.get(at)!.push({ to: other, role: e.from === at ? e.role : `${e.role} of` });
      queue.push(other);
    }
  }
  const kind = new Map(report.nodes.map((n) => [n.address, n.description]));
  const render = (address: string, role: string | null): HTMLElement =>
    h("li", {}, role ? h("span", { class: "role" }, role + " · ") : null, addr(address, { link: `/scan/${cluster}/${address}` }), " ", h("span", { class: "muted small" }, kind.get(address) ?? ""),
      children.has(address) ? h("ul", {}, children.get(address)!.map((c) => render(c.to, c.role))) : null);
  return h("ul", { class: "tree", "aria-label": "Dependency tree from the scanned address" }, render(report.target, null));
}

function evidenceDrawer(f: Finding | null, cluster: ClusterId): HTMLElement {
  if (!f) return h("aside", { class: "panel drawer", "aria-label": "Evidence" }, h("h3", {}, "Evidence"), h("p", { class: "muted small" }, "Select a finding to see why QSHIFT reports it, the exact account fields it rests on, and its limits."));
  const list = (items: string[]) => (items.length ? h("ul", {}, items.map((i) => h("li", {}, i))) : null);
  return h("aside", { class: "panel drawer", "aria-label": "Evidence", tabindex: "-1" },
    h("p", { class: "small muted", style: "margin:0 0 4px" }, `${f.ruleId} · version ${f.ruleVersion}`),
    h("h3", {}, f.title),
    f.dimension === "cryptographic-transition" ? h("p", { style: "margin:8px 0 0" }, labelChip(f.state)) : h("p", { style: "margin:8px 0 0" }, severity(f.severity)),
    h("dl", {},
      h("div", {}, h("dt", {}, "Why"), h("dd", {}, f.rationale)),
      h("div", {}, h("dt", {}, "What you can do"), h("dd", {}, f.remediation)),
      f.prerequisites.length ? h("div", {}, h("dt", {}, "Depends on"), h("dd", {}, list(f.prerequisites))) : null,
      f.limits.length ? h("div", {}, h("dt", {}, "Limits of this finding"), h("dd", {}, list(f.limits))) : null,
      h("div", {}, h("dt", {}, "Subject"), h("dd", {}, addr(f.subject, { full: true, link: explorer(f.subject, cluster) }), " ", copyButton(f.subject))),
      f.dependencyPath.length > 1 ? h("div", {}, h("dt", {}, "Path from the scanned address"), h("dd", { class: "mono" }, f.dependencyPath.map(short).join(" → "))) : null,
      h("div", {}, h("dt", {}, "Evidence"),
        h("dd", {}, f.evidence.length === 0 ? "This finding rests on the capability manifest, not on an account field." : f.evidence.map((e) =>
          h("div", { class: "ev" },
            h("div", {}, "Account ", addr(e.address, { link: explorer(e.address, cluster) })),
            h("div", {}, "Field ", h("span", { class: "mono" }, e.field), " = ", h("span", { class: "mono" }, e.value.length > 60 ? short(e.value) : e.value)),
            h("div", { class: "muted" }, e.slot === null ? "Slot unknown" : `Read at slot ${e.slot}`, e.dataSha256 ? ` · data sha-256 ${e.dataSha256.slice(0, 16)}…` : ""))))),
    ),
  );
}

export function reportView(ctx: Ctx, cluster: ClusterId, address: string, mode: "scan" | "wallet" = "scan"): HTMLElement {
  const root = page();
  const load = async (refresh = false) => {
    clear(root);
    root.append(h("div", { class: "plain" }, h("div", { class: "checking", role: "status" }, statusIcon("wait"), h("div", {}, h("strong", {}, refresh ? "Reading it again…" : "Checking this address…"), h("p", { class: "muted" }, `Reading public data for ${short(address)} on ${cluster}. This usually takes a few seconds.`)))));
    try {
      const res = await api<ScanResponse>("/v1/scans", { cluster, address, ...(refresh ? { refresh: true } : {}) });
      if (!root.isConnected && root.parentNode === null && refresh) return;
      clear(root);
      noteReport(res.manifest);
      root.append(...renderReport(ctx, res, mode, () => void load(true)));
    } catch (e) {
      clear(root);
      root.append(h("div", { class: "plain" }, h("h1", { style: "font-size:24px;margin-bottom:14px" }, "We couldn’t check this address"), errorBox(e, () => void load(refresh)), h("p", { class: "muted", style: "margin-top:12px" }, "Nothing was signed or sent. ", site.staticMode ? h("a", { href: "/data-source", "data-link": true }, "Change the data source") : "You can also run the open-source engine locally with your own RPC provider.")));
    }
  };
  void load();
  return root;
}

function renderReport(ctx: Ctx, res: ScanResponse, mode: "scan" | "wallet", refresh: () => void): HTMLElement[] {
  const m = res.manifest;
  const r = m.report;
  const cluster = r.cluster;
  const cap = ctx.caps.capabilities.find((c) => c.cluster === cluster);
  const registryLive = !!cap && cap.features.recoveryKeyRegistry.enabled && cap.features.recoveryKeyRegistry.state === "activated-verified";
  const plain = plainSummary(r, registryLive);

  // ---- technical report (collapsed by default) ----
  const drawerSlot = h("div", {});
  let selectedRow: HTMLElement | null = null;
  const rows = new Map<string, HTMLElement>();
  const select = (f: Finding, row: HTMLElement) => {
    selectedRow?.removeAttribute("aria-selected");
    selectedRow = row;
    row.setAttribute("aria-selected", "true");
    clear(drawerSlot);
    const drawer = evidenceDrawer(f, cluster);
    drawerSlot.append(drawer);
    drawer.scrollIntoView({ block: "nearest" });
  };
  drawerSlot.append(evidenceDrawer(null, cluster));
  const findingRow = (f: Finding, cells: (Node | string)[]): HTMLTableRowElement => {
    const row = h("tr", { class: "selectable", tabindex: "0", "aria-label": `${f.title}. Show evidence.` }, cells.map((c) => h("td", {}, c)));
    row.addEventListener("click", () => select(f, row));
    row.addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key === "Enter" || (e as KeyboardEvent).key === " ") {
        e.preventDefault();
        select(f, row);
      }
    });
    rows.set(f.id, row);
    return row;
  };
  const crypto = r.findings.filter((f) => f.dimension === "cryptographic-transition");
  const admin = r.findings.filter((f) => f.dimension === "admin-control");
  const cov = r.findings.filter((f) => f.dimension === "coverage");
  const c = r.coverage;
  const techMain: (Node | null)[] = [
    h("div", { class: "report-head" },
      h("div", { class: "kind" }, r.targetDescription),
      h("div", { class: "summary" }, labelChip(r.summary.label), h("p", {}, r.summary.text.replace(/^[^.]+\.\s*/, ""))),
      h("div", { class: "meta" },
        h("span", {}, "Cluster ", h("b", {}, cluster)),
        h("span", {}, "Slots ", h("b", {}, c.slotMin === null ? "unknown" : c.slotMin === c.slotMax ? String(c.slotMin) : `${c.slotMin}–${c.slotMax}`), ` (${m.bundle.commitment})`),
        h("span", {}, "Coverage ", h("b", {}, c.complete ? "complete within bounds" : "incomplete")),
        h("span", {}, "Ruleset ", h("b", {}, r.engine.ruleset))),
      h("div", { class: "actions" },
        h("a", { class: "btn", href: `/verify/${m.digest.value}`, "data-link": true }, "Verify this report"),
        h("a", { class: "btn", href: `/migrate/${cluster}/${r.target}`, "data-link": true }, "Migration plan"),
        explorer(r.target, cluster) ? h("a", { class: "btn", href: explorer(r.target, cluster)!, rel: "noopener noreferrer", target: "_blank" }, "Open in Solana Explorer") : null)),
    block("How each role is authorized", `${crypto.length} finding${crypto.length === 1 ? "" : "s"}`,
      table(["Status", "Finding", "Held by"], crypto.map((f) => findingRow(f, [labelChip(f.state), f.evidence[0] && f.evidence[0].address !== f.subject ? h("span", {}, f.title, h("span", { class: "sub" }, "on ", addr(f.evidence[0].address))) : f.title, addr(f.subject)])), "Authorization findings", "No authority roles were found.")),
    block("Admin controls", `${admin.length} finding${admin.length === 1 ? "" : "s"}`,
      table(["Severity", "Finding", "Account"], admin.map((f) => findingRow(f, [severity(f.severity), f.title, addr(f.subject)])), "Admin control findings", "No admin controls were found on the accounts read.")),
    block("Dependencies", `${r.nodes.length} accounts, ${r.edges.length} links`,
      h("div", { class: "panel" }, dependencyTree(r, cluster)),
      h("details", { style: "margin-top:10px" }, h("summary", { class: "small" }, "Show as a table"),
        table(["From", "Role", "To", "Basis"], r.edges.map((e) => h("tr", {}, h("td", {}, addr(e.from)), h("td", {}, e.role), h("td", {}, addr(e.to)), h("td", {}, `${e.status}: `, h("span", { class: "mono" }, e.field)))), "Dependency links", "This account has no links to other accounts."))),
    block("Coverage", c.complete ? "complete within bounds" : "incomplete",
      h("div", { class: "panel" },
        h("p", {}, `${c.nodesFetched} accounts read; ${c.nodesUnfetched} referenced but not retrieved.`),
        cov.length ? table(["Status", "Finding", "Account"], cov.map((f) => findingRow(f, [labelChip(f.state), f.title, addr(f.subject)])), "Coverage findings", "") : null,
        c.providerFailures.length ? h("p", {}, h("strong", {}, "Provider failures: "), c.providerFailures.map((pf) => `${pf.method} (${pf.errorCode ?? "error"})`).join(", ")) : null,
        c.unsupportedParsers.length ? h("p", {}, h("strong", {}, "Not interpreted: "), c.unsupportedParsers.map((u) => short(u.address)).join(", ")) : null,
        c.truncatedAccounts.length ? h("p", {}, h("strong", {}, "Data truncated: "), c.truncatedAccounts.map(short).join(", ")) : null,
        h("ul", { class: "small muted", style: "margin:8px 0 0;padding-left:18px" }, c.notes.map((n) => h("li", {}, n))))),
  ];
  const tech = h("details", { class: "tech" },
    h("summary", {}, h("strong", {}, "Technical details"), h("span", { class: "muted" }, " — for developers and auditors: every finding, the evidence behind it, and how to verify it")),
    h("div", { class: "grid2", style: "margin-top:18px" }, h("div", {}, ...techMain), drawerSlot));
  const showEvidence = (findingId: string) => {
    tech.open = true;
    const row = rows.get(findingId);
    if (row) {
      row.click();
      row.scrollIntoView({ block: "center" });
      row.focus({ preventScroll: true });
    }
  };

  // ---- the plain answer ----
  const top: (Node | null)[] = [
    h("div", { class: "who" }, h("span", { class: "who-kind" }, plain.kind), h("span", { class: "mono who-addr", title: r.target }, short(r.target)), copyButton(r.target, "Copy address")),
    res.freshness.fixtureData ? h("p", { class: "callout warn" }, h("strong", {}, "Synthetic fixture. "), "This account does not exist on any Solana cluster. It is test data for trying the interface.") : null,
    h("div", { class: `verdict ${plain.tone}`, role: "status" },
      statusIcon(plain.tone),
      h("div", {}, h("p", { class: "verdict-word" }, STATUS_WORD[plain.tone]), h("h1", {}, plain.headline), h("p", {}, plain.lead))),
    plain.incomplete ? h("p", { class: "callout warn" }, h("strong", {}, "We couldn’t read everything. "), "Part of the data didn’t load, so this answer may be incomplete. Anything missing is unknown, not a problem. Try again in a moment.") : null,
    plain.answers.length ? h("div", { class: "answers" }, plain.answers.map((a) =>
      h("div", { class: `answer ${a.tone}` }, h("div", { class: "q" }, a.question), h("div", { class: "a" }, statusIcon(a.tone), a.answer), h("p", {}, a.detail)))) : null,
    plain.notes.length ? h("section", { class: "block" }, h("h2", {}, "Worth a look"),
      h("ul", { class: "notes" }, plain.notes.map((n) => h("li", { class: n.tone },
        statusIcon(n.tone),
        h("div", {}, h("strong", {}, n.title), h("p", {}, n.detail)),
        n.findingId ? h("button", { type: "button", class: "quiet", onclick: () => showEvidence(n.findingId!) }, "See the evidence") : null)))) : null,
    plain.good.length ? h("details", { class: "goodsigns" }, h("summary", {}, `Good signs (${plain.good.length})`),
      h("ul", { class: "notes" }, plain.good.map((n) => h("li", { class: "ok" }, statusIcon("ok"), h("div", {}, h("strong", {}, n.title), h("p", {}, n.detail)))))) : null,
  ];
  if (r.inventory) {
    const inv = r.inventory;
    const parts = [`${units(inv.lamports, 9)} SOL`, `${inv.tokenAccounts.length} token${inv.tokenAccounts.length === 1 ? "" : "s"}`];
    if (inv.stakeAccounts.length) parts.push(`${inv.stakeAccounts.length} stake account${inv.stakeAccounts.length === 1 ? "" : "s"}`);
    top.push(h("section", { class: "block" }, h("h2", {}, mode === "wallet" ? "What it holds (watch-only)" : "What it holds"),
      h("p", { class: "holds" }, parts.join(" · "), inv.truncated ? " (list cut short)" : ""),
      inv.tokenAccounts.length || inv.stakeAccounts.length ? h("details", {}, h("summary", { class: "small" }, "Show the list"),
        table(["Token account", "Mint", "Program", { text: "Amount (base units)", num: true }, "Delegate", "State"],
          inv.tokenAccounts.map((t) => h("tr", {}, h("td", {}, addr(t.address, { link: `/scan/${cluster}/${t.address}` })), h("td", {}, addr(t.mint, { link: `/scan/${cluster}/${t.mint}` })), h("td", {}, t.program === "token-2022" ? "Token-2022" : "SPL Token"), h("td", { class: "num" }, units(t.amount, 0)), h("td", {}, t.delegate ? [addr(t.delegate), h("span", { class: "sub" }, `up to ${units(t.delegatedAmount, 0)}`)] : h("span", { class: "muted" }, "none")), h("td", {}, t.state))),
          "Token accounts owned by this address", "No tokens were found."),
        inv.stakeAccounts.length ? table(["Stake account", "Staker", "Withdrawer", { text: "SOL", num: true }], inv.stakeAccounts.map((st) => h("tr", {}, h("td", {}, addr(st.address, { link: `/scan/${cluster}/${st.address}` })), h("td", {}, addr(st.staker)), h("td", {}, addr(st.withdrawer)), h("td", { class: "num" }, units(st.lamports, 9)))), "Stake accounts", "") : null,
        h("ul", { class: "small muted", style: "padding-left:18px;margin-top:8px" }, inv.limits.map((l) => h("li", {}, l)))) : null));
  }
  // Portfolio: check each token this wallet holds, once per token, a couple at a time.
  if (r.inventory && r.inventory.tokenAccounts.length > 0) {
    const LIMIT = 30;
    const mints = [...new Set(r.inventory.tokenAccounts.map((t) => t.mint))];
    const queue = mints.slice(0, LIMIT);
    const total = queue.length;
    const list = h("ul", { class: "notes tokens" });
    const progress = h("p", { class: "small muted", role: "status" });
    const btn = h("button", { type: "button" }, total === 1 ? "Check this token" : `Check these ${total} tokens`);
    btn.addEventListener("click", async () => {
      btn.setAttribute("disabled", "");
      const counts = { ok: 0, look: 0, danger: 0, unknown: 0, wait: 0 };
      let done = 0;
      const worker = async () => {
        for (;;) {
          const mint = queue.shift();
          if (mint === undefined || !list.isConnected) return;
          let tone: "ok" | "look" | "danger" | "unknown" | "wait" = "unknown";
          let headline = "We couldn’t read this token";
          try {
            const one = await api<ScanResponse>("/v1/scans", { cluster, address: mint });
            const ps = plainSummary(one.manifest.report, registryLive);
            tone = ps.kind === "Token" ? ps.tone : "unknown";
            headline = ps.kind === "Token" ? ps.headline : "This isn’t a token QSHIFT can read";
          } catch {
            /* reported as unknown: an outage is not a verdict about the token */
          }
          counts[tone]++;
          done++;
          list.append(h("li", { class: tone }, statusIcon(tone), h("div", {}, h("strong", {}, headline), h("p", { class: "mono" }, short(mint))), h("a", { class: "btn", href: `/scan/${cluster}/${mint}`, "data-link": true }, "Open")));
          progress.textContent = done < total ? `Checked ${done} of ${total}…` : `Checked ${total} token${total === 1 ? "" : "s"}: ${counts.ok} fine, ${counts.look} worth a look, ${counts.danger} with a real risk${counts.unknown ? `, ${counts.unknown} couldn’t be read` : ""}.`;
        }
      };
      await Promise.all([worker(), worker()]);
      btn.remove();
    });
    top.push(h("section", { class: "block" }, h("h2", {}, "The tokens it holds"),
      h("p", { class: "muted" }, "A wallet being fine says nothing about the tokens in it. Check who controls each one."),
      btn, progress, list,
      mints.length > LIMIT ? h("p", { class: "small muted" }, `This wallet holds ${mints.length} different tokens; the first ${LIMIT} are checked.`) : null));
  }
  top.push(
    h("section", { class: "block" }, h("h2", {}, "What to do now"), h("ul", { class: "todo" }, plain.nextSteps.map((t) => h("li", {}, statusIcon("ok"), h("span", {}, t))))),
    h("div", { class: "actions", style: "margin-top:22px" },
      h("a", { class: "btn primary", href: "/scan", "data-link": true }, "Check another address"),
      h("button", { type: "button", onclick: () => downloadJson(`qshift-${short(r.target).replace("…", "-")}-${m.digest.value.slice(0, 8)}.json`, m) }, "Download this report"),
      copyButton(shareUrl(`/scan/${cluster}/${r.target}`), "Copy link"),
      h("a", { class: "btn", href: `/lab/${cluster}/${r.target}`, "data-link": true, title: "Simulate a stolen key or broken signatures. Nothing is sent." }, "What if a key is stolen?"),
      h("a", { class: "btn", href: "/learn", "data-link": true }, "What do these words mean?")),
    h("p", { class: "small muted readline" }, `Read from ${cluster}${res.freshness.sources?.length ? ` via ${res.freshness.sources.join(" and ")}` : ""} on ${new Date(m.createdAt).toLocaleString()}. A snapshot of public data, not a guarantee or advice. `, h("button", { type: "button", class: "quiet", onclick: refresh }, "Read again")),
    tech,
  );
  return [h("div", { class: "plain" }, ...top)];
}

export function scanLanding(ctx: Ctx): HTMLElement {
  return page(
    h("h1", { style: "font-size:30px" }, "Check an address"),
    h("p", { class: "lede muted", style: "margin:10px 0 18px" }, "Works for wallets, tokens and programs. You only paste a public address: QSHIFT never asks you to connect a wallet or sign anything."),
    searchForm(ctx),
    exampleLinks(ctx),
    ctx.caps.fixtureMode && ctx.cluster === "localnet"
      ? block("Synthetic examples", "fixture mode", table(["Example", "What it shows", "Address"], ctx.caps.fixtureDirectory.map((d) => h("tr", {}, h("td", {}, h("a", { href: `/scan/localnet/${d.address}`, "data-link": true }, d.label)), h("td", {}, d.description), h("td", {}, addr(d.address)))), "Synthetic example accounts", ""))
      : null,
    block("What you’ll see", null, h("ul", { class: "facts" },
      h("li", {}, statusIcon("ok"), h("div", {}, h("strong", {}, "Green check"), h("p", {}, "Fine. Nothing to do."))),
      h("li", {}, statusIcon("look"), h("div", {}, h("strong", {}, "Amber warning"), h("p", {}, "Worth a look. We tell you what and why."))),
      h("li", {}, statusIcon("danger"), h("div", {}, h("strong", {}, "Red alert"), h("p", {}, "A real risk you should know about before going further."))),
      h("li", {}, statusIcon("wait"), h("div", {}, h("strong", {}, "Clock"), h("p", {}, "Not available yet. Nothing for you to do until it is."))))),
  );
}

// --- Verify ------------------------------------------------------------------------------

export function verifyView(ctx: Ctx, reportId: string | null): HTMLElement {
  const area = h("textarea", { class: "mono", id: "manifest", spellcheck: "false", "aria-describedby": "manifest-hint", placeholder: "Paste the JSON you downloaded from a report" });
  const file = h("input", { type: "file", accept: "application/json,.json", "aria-label": "Choose a manifest file" });
  const out = h("div", { "aria-live": "polite" });
  let loaded: unknown = null;

  file.addEventListener("change", async () => {
    const f = file.files?.[0];
    if (!f) return;
    if (f.size > 4 * 1024 * 1024) {
      clear(out);
      out.append(h("p", { class: "callout bad", role: "alert" }, "That file is larger than 4 MB, the maximum manifest size."));
      return;
    }
    area.value = await f.text();
  });

  const showResult = (v: VerificationResult, live: LiveDiff | null, manifest: EvidenceManifest | null) => {
    clear(out);
    const cls = { pass: "ok", fail: "bad", warn: "warn", skipped: "" } as const;
    const word = { pass: "Pass", fail: "Fail", warn: "Caution", skipped: "Not done" } as const;
    out.append(
      h("p", { class: `callout ${v.ok ? "" : v.outcome === "failed" ? "bad" : "warn"}`, role: "status" }, h("strong", {}, v.ok ? "Local replay passed. " : v.outcome === "failed" ? "Verification failed. " : "Not verified. "),
        v.ok ? "This report is intact and this engine reproduces the same findings from the evidence inside it. That is integrity, not authenticity: it does not show who produced the report or that the evidence matches the chain."
          : v.outcome === "failed" ? "Do not rely on this report."
          : "The file is intact, but a verdict could not be reached: see the cautions below. Treat it as unverified."),
      h("div", { class: "panel", style: "margin-top:12px" }, h("ul", { class: "checks" }, v.checks.map((c) => h("li", {}, h("span", {}, h("span", { class: `state ${cls[c.status]}` }, word[c.status])), h("span", {}, h("strong", {}, c.title), h("span", { class: "sub muted small", style: "display:block" }, c.detail)))))),
    );
    if (v.ok && manifest) {
      const btn = h("button", { type: "button" }, "Compare with live state");
      const liveOut = h("div", { style: "margin-top:12px" });
      btn.addEventListener("click", async () => {
        btn.setAttribute("disabled", "");
        clear(liveOut);
        liveOut.append(h("p", { class: "loading", role: "status" }, "Reading current state…"));
        try {
          const r = await api<{ verification: VerificationResult; live: LiveDiff | null }>("/v1/verify", { manifest, compareLive: true });
          clear(liveOut);
          if (r.live) liveOut.append(renderLive(r.live));
        } catch (e) {
          clear(liveOut);
          liveOut.append(errorBox(e));
        }
        btn.removeAttribute("disabled");
      });
      out.append(h("div", { style: "margin-top:16px" }, h("p", { class: "muted small" }, "Local replay used only the file. Comparing with live state sends the manifest to this server, which re-reads the same accounts through its RPC provider. RPC responses are not state proofs."), btn, liveOut,
        h("p", { style: "margin-top:12px" }, h("a", { href: `/scan/${manifest.report.cluster}/${manifest.report.target}`, "data-link": true }, "Open a fresh scan of this address"))));
    }
    if (live) out.append(renderLive(live));
  };

  const verify = async () => {
    clear(out);
    let parsed: unknown;
    try {
      parsed = loaded ?? JSON.parse(area.value);
    } catch {
      out.append(h("p", { class: "callout bad", role: "alert" }, "That is not valid JSON. Paste the whole file you downloaded from a report."));
      return;
    }
    out.append(h("p", { class: "loading", role: "status" }, "Replaying rules in your browser…"));
    try {
      // The open-source core runs here, in the page. Nothing is uploaded.
      const core = await import("@qshift/core");
      const result = await core.verifyManifest(parsed, { now: () => new Date(), knownCapabilities: ctx.caps.capabilities });
      let manifest: EvidenceManifest | null = null;
      try {
        manifest = core.validateManifest(parsed);
      } catch {
        manifest = null;
      }
      showResult(result, null, manifest);
    } catch {
      clear(out);
      out.append(h("p", { class: "callout bad", role: "alert" }, "The verifier could not run in this browser."));
    }
  };

  if (reportId) {
    out.append(h("p", { class: "loading", role: "status" }, "Fetching the report…"));
    api<EvidenceManifest>(`/v1/reports/${reportId}`).then(
      (m) => {
        loaded = m;
        area.value = JSON.stringify(m);
        void verify().then(() => (loaded = null));
      },
      (e) => {
        clear(out);
        // On the static site a report exists only in the tab that made it: nothing is uploaded.
        if (site.staticMode) out.append(h("p", { class: "callout warn", role: "status" }, h("strong", {}, "This report isn’t in this tab. "), "QSHIFT keeps reports in the browser tab that made them and never uploads them, so a report link doesn’t work in another tab or on another device. Download the report where it was made (“Download this report”), then paste or upload the file here."));
        else out.append(errorBox(e));
      },
    );
  }
  area.addEventListener("input", () => (loaded = null));

  return page(
    h("h1", { style: "font-size:30px" }, "Verify a report"),
    h("p", { class: "lede muted", style: "margin:10px 0 18px" }, "A QSHIFT report carries the account bytes it was computed from. Verification recomputes its digest, checks every snapshot hash and re-runs the public rules — in your browser, with nothing uploaded."),
    h("div", { class: "grid2" },
      h("div", {},
        h("div", { class: "field" }, h("label", { for: "manifest" }, "Evidence manifest (JSON)"), area, h("p", { class: "hint", id: "manifest-hint" }, "Or choose the file: ", file)),
        h("button", { class: "primary", type: "button", onclick: () => void verify() }, "Verify locally"),
        h("div", { style: "margin-top:18px" }, out)),
      h("aside", { class: "panel" }, h("h3", {}, "What verification does and does not show"),
        h("ul", { class: "small", style: "padding-left:18px" },
          h("li", {}, "Shows: the file is unmodified since its digest was computed, and the findings follow from the evidence in it."),
          h("li", {}, "Does not show: who produced the file. Reports are not signed in this release."),
          h("li", {}, "Does not show: that the evidence matches the chain. An RPC response is not a state proof."),
          h("li", {}, "Does not show: anything is “quantum-safe”. QSHIFT issues no such certification.")))),
  );
}

function renderLive(live: LiveDiff): HTMLElement {
  const list = (title: string, items: { id: string; title: string }[]) => (items.length ? h("div", {}, h("h3", { style: "margin-top:10px" }, title), h("ul", { class: "small" }, items.map((i) => h("li", {}, i.title, " ", h("span", { class: "muted mono" }, i.id.split(":")[0]))))) : null);
  return h("div", { class: "panel" },
    h("p", {}, h("span", { class: `state ${live.identical ? "ok" : "warn"}` }, live.identical ? "No differences" : "State differs"), ` Fresh read at ${new Date(live.comparedAt).toLocaleString()}.`),
    live.identical ? null : h("p", { class: "small" }, `${live.changedAccounts.length} account(s) changed. A difference usually means on-chain state changed after the report was made.`),
    list("New findings", live.findingsAdded), list("Findings no longer present", live.findingsRemoved), list("Findings that changed", live.findingsChanged),
    h("ul", { class: "small muted", style: "padding-left:18px;margin-top:8px" }, live.notes.map((n) => h("li", {}, n))));
}

// --- Migrate -------------------------------------------------------------------------------

export function migrateView(ctx: Ctx, cluster: ClusterId | null, address: string | null): HTMLElement {
  const cap = ctx.caps.capabilities.find((c) => c.cluster === (cluster ?? ctx.cluster)) ?? ctx.caps.capabilities[0]!;
  const reg = cap.features.recoveryKeyRegistry;
  const out = h("div", { "aria-live": "polite" });
  const origin = h("select", { id: "origin" }, [["", "Prefer not to say"], ["seed-phrase", "From a seed phrase"], ["imported-without-seed", "Imported without a seed phrase"], ["hardware", "On a hardware wallet"], ["custodial", "Held by a custodian"], ["unsure", "Not sure"]].map(([v, t]) => h("option", { value: v }, t)));

  const load = async () => {
    if (!cluster || !address) return;
    clear(out);
    out.append(h("p", { class: "loading", role: "status" }, "Reading the address and building a plan…"));
    try {
      const scan = await api<ScanResponse>("/v1/scans", { cluster, address });
      const plan = await api<MigrationPlan>("/v1/migration/plans", { reportId: scan.reportId, ...(origin.value ? { statedKeyOrigin: origin.value } : {}) });
      clear(out);
      const cats: [MigrationPlan["steps"][number]["category"], string, string][] = [
        ["preparation", "Prepare now", "Needs no protocol feature."],
        ["classical-hygiene", "Optional hygiene", "Good practice today. Not post-quantum migration; changes no label."],
        ["pq-migration", "Post-quantum migration", "The actual migration. Waits for Solana's native registry."],
      ];
      out.append(
        h("div", { class: "actions", style: "margin:0 0 6px" }, h("button", { type: "button", onclick: () => downloadJson(`qshift-plan-${short(plan.target).replace("…", "-")}.json`, plan) }, "Export plan (JSON)"), h("a", { class: "btn", href: `/scan/${cluster}/${address}`, "data-link": true }, "Open the full report")),
        block("Who holds what", `${plan.matrix.length} role${plan.matrix.length === 1 ? "" : "s"}`,
          table(["Account", "Role", "Held by", "Holder", "Status"], plan.matrix.map((row) => h("tr", {}, h("td", {}, addr(row.account), h("span", { class: "sub" }, row.accountKind)), h("td", {}, row.role), h("td", {}, addr(row.holder)), h("td", {}, row.holderKind), h("td", {}, labelChip(row.label)))), "Owner and authority matrix", "No authority roles were found for this address.")),
        ...cats.map(([cat, title, sub]) => {
          const steps = plan.steps.filter((s) => s.category === cat);
          return block(title, sub, steps.length === 0 ? h("p", { class: "empty" }, "Nothing in this group for this address.") :
            h("div", { class: "tablewrap" }, h("table", {}, h("caption", { class: "sr" }, title), h("tbody", {}, steps.map((s) => h("tr", {}, h("td", { style: "width:150px" }, h("span", { class: `state ${s.state === "blocked-by-capability" ? "warn" : ""}` }, s.state === "blocked-by-capability" ? "Waiting on protocol" : "Planned")), h("td", {}, h("strong", {}, s.title), s.subject ? [" ", addr(s.subject)] : null, h("span", { class: "sub" }, s.detail), s.blockedBy ? h("span", { class: "sub" }, s.blockedBy) : null)))))));
        }),
        h("ul", { class: "small muted", style: "margin-top:18px;padding-left:18px" }, plan.notes.map((n) => h("li", {}, n))),
      );
    } catch (e) {
      clear(out);
      out.append(errorBox(e, load));
    }
  };
  origin.addEventListener("change", () => void load());
  void load();

  return page(
    h("h1", { style: "font-size:30px" }, "Plan your migration"),
    h("p", { class: "lede muted", style: "margin:10px 0 14px" }, "A read-only plan for an address you paste. It lists what you can prepare now and what has to wait. QSHIFT builds no transactions here and will not ask you to sign."),
    h("p", { class: "callout" }, h("strong", {}, `Recovery-key registry on ${cap.cluster}: ${STATE_TEXT[reg.state] ?? reg.state}. `), reg.summary, " You do not need to move funds."),
    h("div", { style: "margin:18px 0" }, searchForm(ctx, { base: "/migrate", button: "Build plan", value: address ?? "" })),
    h("div", { class: "field", style: "max-width:340px" }, h("label", { for: "origin" }, "How was the key for this address created? (optional)"), origin, h("p", { class: "hint" }, "Recorded as your statement, unverified. An address reveals nothing about key origin. Never type a seed phrase here.")),
    out,
  );
}

// --- Pulse -----------------------------------------------------------------------------------

export function pulseView(ctx: Ctx): HTMLElement {
  const cap = ctx.caps.capabilities.find((c) => c.cluster === ctx.cluster) ?? ctx.caps.capabilities[0]!;
  const metrics = h("div", { class: "cols" }, h("p", { class: "loading", role: "status" }, "Loading…"));
  api<{ metrics: PulseMetric[]; note: string }>(`/v1/network/metrics?cluster=${ctx.cluster}`).then(
    (res) => {
      clear(metrics);
      for (const m of res.metrics) {
        metrics.append(h("div", { class: "panel" }, h("h3", {}, m.title), m.value === null ? h("p", { class: "metric na", style: "margin:8px 0 4px" }, "Not available") : h("p", { class: "metric", style: "margin:8px 0 4px" }, String(m.value)), h("p", { class: "small muted", style: "margin:0" }, m.note)));
      }
    },
    (e) => {
      clear(metrics);
      metrics.append(errorBox(e));
    },
  );
  const today = new Date().toISOString().slice(0, 10);
  return page(
    h("h1", { style: "font-size:30px" }, "Transition pulse"),
    h("p", { class: "lede muted", style: "margin:10px 0 6px" }, `What has happened, what is planned, and what QSHIFT can observe on ${ctx.cluster}. Every row cites its source. Targets are goals stated by their authors, not promises.`),
    block("Registry activity", "accounts, not users", metrics, h("p", { class: "small muted", style: "margin-top:8px" }, "Before activation these are shown as not available. They are never shown as zero, and QSHIFT does not estimate adoption.")),
    block("Capabilities", `manifest ${cap.manifestVersion}, sources checked ${cap.sourcesVerifiedAt}`, capabilityTable(ctx, cap),
      h("p", { class: "small muted", style: "margin-top:8px" }, `On-chain activation observed by QSHIFT: ${cap.observedSlot === null ? "none yet" : `slot ${cap.observedSlot}`}. Candidate schemes named by the Foundation: ${cap.candidateSchemes.map((s) => `${s.name} (${s.signatureBytes}-byte signatures)`).join(", ")}.`)),
    block("Milestones", null, h("ol", { class: "timeline" }, ctx.caps.milestones.map((m) =>
      h("li", { class: m.kind === "target" ? "target" : "" }, h("time", { datetime: m.date }, `${m.date}${m.kind === "target" ? (m.date < today ? " · target date passed" : " · target") : ""}`), h("strong", {}, m.title), m.who ? h("span", { class: "muted" }, ` — ${m.who}`) : null, m.note ? h("span", { class: "small muted", style: "display:block" }, m.note) : null, h("span", { style: "display:block" }, sourceLinks(ctx, m.sourceIds)))))),
    block("Sources", `${ctx.caps.sources.length}`, table(["Source", "Publisher", "Published", "How it was checked"], ctx.caps.sources.map((s) => h("tr", {}, h("td", {}, h("a", { href: s.url, rel: "noopener noreferrer", target: "_blank" }, s.title)), h("td", {}, s.publisher), h("td", {}, s.published ?? "—"), h("td", {}, s.verification))), "Protocol sources", "")),
  );
}

// --- Launch ------------------------------------------------------------------------------------

interface DryRun { valid: boolean; executableReason: string; issues: { level: string; field: string; message: string }[]; steps: { order: number; action: string; irreversible: boolean }[]; baseUnits: string | null; disclosures: string[] }

export function launchView(_ctx: Ctx): HTMLElement {
  const text = (id: string, label: string, hint: string, value = "", cls = "") => {
    const input = h("input", { type: "text", id, class: cls, value, autocomplete: "off", spellcheck: "false" });
    return { input, field: h("div", { class: "field" }, h("label", { for: id }, label), input, h("p", { class: "hint" }, hint)) };
  };
  const check = (id: string, label: string) => {
    const input = h("input", { type: "checkbox", id });
    return { input, field: h("div", { class: "field" }, h("label", { for: id, style: "font-weight:500;display:flex;gap:8px;align-items:flex-start" }, input, h("span", {}, label))) };
  };
  const program = h("select", { id: "program" }, h("option", { value: "spl-token" }, "SPL Token"), h("option", { value: "token-2022" }, "Token-2022"));
  const decimals = text("decimals", "Decimals", "0–18. Cannot be changed later. Most Solana tokens use 6 or 9.", "6");
  const supply = text("supply", "Initial supply (whole tokens)", "Digits only, no separators.", "1000000000");
  const mintAuth = text("mintauth", "Mint authority", "The address that will be allowed to mint.", "", "addr");
  const freezeAuth = text("freezeauth", "Freeze authority (optional)", "Leave empty for none.", "", "addr");
  const revokeMint = check("revokemint", "Revoke the mint authority after the initial mint. Irreversible: no more tokens can ever be minted.");
  const revokeFreeze = check("revokefreeze", "Revoke the freeze authority. Irreversible.");
  const permDelegate = text("permdelegate", "Permanent delegate (Token-2022, optional)", "Off by default. A permanent delegate can move or burn every holder's tokens.", "", "addr");
  const ackDelegate = check("ackdelegate", "I understand a permanent delegate can never be removed by holders and will be shown to them as a high-severity control.");
  const out = h("div", { "aria-live": "polite" });

  const submit = async (e: Event) => {
    e.preventDefault();
    clear(out);
    const ack: string[] = [];
    if (revokeMint.input.checked) ack.push("revoke-mint-authority");
    if (revokeFreeze.input.checked) ack.push("revoke-freeze-authority");
    const config = {
      cluster: "devnet", program: program.value, decimals: /^\d+$/.test(decimals.input.value.trim()) ? Number(decimals.input.value.trim()) : decimals.input.value,
      initialSupply: supply.input.value.trim(), mintAuthority: mintAuth.input.value.trim(), freezeAuthority: freezeAuth.input.value.trim() || null,
      revokeMintAuthorityAfterMint: revokeMint.input.checked, revokeFreezeAuthority: revokeFreeze.input.checked,
      permanentDelegate: permDelegate.input.value.trim() || null, acknowledgePermanentDelegate: ackDelegate.input.checked, acknowledgeIrreversible: ack,
    };
    try {
      const r = await api<DryRun>("/v1/launch/validate", { config });
      out.append(h("div", {},
        h("p", { class: `callout ${r.valid ? "" : "bad"}`, role: "status" }, h("strong", {}, r.valid ? "Configuration is valid. " : "Configuration has problems. "), r.valid ? "This is a dry run. Nothing was created." : "Fix the errors below."),
        r.issues.length ? h("ul", { style: "padding-left:18px" }, r.issues.map((i) => h("li", {}, h("span", { class: `state ${i.level === "error" ? "bad" : "warn"}` }, i.level === "error" ? "Error" : "Warning"), " ", i.message))) : null,
        r.steps.length ? h("div", { class: "panel", style: "margin-top:12px" }, h("h3", {}, "What creating this token would do, in order"), h("ol", {}, r.steps.map((s) => h("li", { style: "margin-top:6px" }, s.action, s.irreversible ? [" ", h("span", { class: "state bad" }, "Irreversible")] : null))), r.baseUnits ? h("p", { class: "small muted" }, `Supply in base units: ${r.baseUnits}`) : null) : null,
        h("p", { class: "callout warn", style: "margin-top:12px" }, r.executableReason),
        h("ul", { class: "small muted", style: "padding-left:18px;margin-top:10px" }, r.disclosures.map((d) => h("li", {}, d))),
      ));
    } catch (err) {
      out.append(errorBox(err));
    }
  };
  return page(
    h("h1", { style: "font-size:30px" }, "Check a token before you launch it"),
    h("p", { class: "lede muted", style: "margin:10px 0 18px" }, "Validate a configuration and read, in plain language, what each step would do and which steps can never be undone. QSHIFT creates nothing: this is a dry run."),
    h("div", { class: "grid2" },
      h("form", { novalidate: true, onsubmit: (e: Event) => void submit(e) },
        h("div", { class: "field" }, h("label", { for: "program" }, "Token program"), program),
        decimals.field, supply.field, mintAuth.field, freezeAuth.field, revokeMint.field, revokeFreeze.field, permDelegate.field, ackDelegate.field,
        h("button", { class: "primary", type: "submit" }, "Check configuration")),
      h("div", {}, out, h("aside", { class: "panel", style: "margin-top:0" }, h("h3", {}, "What this tool will not do"),
        h("ul", { class: "small", style: "padding-left:18px" }, h("li", {}, "Create, mint or move tokens."), h("li", {}, "Recommend renouncing authorities your business needs."), h("li", {}, "Promise investment quality, compliance or the absence of rug risk."), h("li", {}, "Call an authority revocation “post-quantum protection”."))))),
  );
}

// --- Wallet (watch-only) and Developers ---------------------------------------------------------

export function walletLanding(ctx: Ctx): HTMLElement {
  return page(
    h("h1", { style: "font-size:30px" }, "Watch-only wallet view"),
    h("p", { class: "lede muted", style: "margin:10px 0 18px" }, "See what an address holds and who else can act on it. There is no key in this view and no way to sign or send. Keep using the wallet you already have."),
    searchForm(ctx, { base: "/wallet", button: "View address", placeholder: "Paste a wallet address" }),
    block("Signing is off", null, h("div", { class: "panel" },
      h("p", {}, "QSHIFT does not ship a signing wallet. A self-custody wallet that handles keys needs its own threat model, an external audit and sign-off before it touches funds, and none of that has happened."),
      table(["Signer mode", "State"], [["Watch-only", "Available"], ["External or hardware wallet (classical)", "Not connected in this release"], ["Local classical keys", "Disabled: requires security review"], ["Post-quantum schemes", "Cannot be selected: no official interface exists"]].map(([a, b]) => h("tr", {}, h("td", {}, a), h("td", {}, b))), "Signer modes", ""))),
  );
}

export function developersView(ctx: Ctx): HTMLElement {
  const routes = h("div", {}, h("p", { class: "loading", role: "status" }, "Loading the API contract…"));
  if (site.staticMode) {
    clear(routes);
    routes.append(h("div", { class: "panel" }, h("p", {}, "This website has no server: the engine runs in your browser. The same operations are available as a read-only HTTP API when you run QSHIFT yourself:"), h("pre", {}, "node apps/api/src/main.ts        # web app + API on http://127.0.0.1:8787\ncurl http://127.0.0.1:8787/openapi.json"), h("p", { class: "small muted", style: "margin:0" }, "17 routes, OpenAPI 3.1. No endpoint builds, signs or submits a transaction.")));
  } else api<{ paths: Record<string, Record<string, { summary: string }>> }>("/openapi.json").then(
    (doc) => {
      clear(routes);
      const rows = Object.entries(doc.paths).flatMap(([path, ops]) => Object.entries(ops).map(([method, op]) => h("tr", {}, h("td", {}, h("span", { class: "state" }, method.toUpperCase())), h("td", { class: "mono" }, path), h("td", {}, op.summary))));
      routes.append(table(["Method", "Path", "What it does"], rows, "API endpoints", ""));
    },
    (e) => {
      clear(routes);
      routes.append(errorBox(e));
    },
  );
  const rules = h("div", {}, h("p", { class: "loading", role: "status" }, "Loading rules…"));
  api<{ ruleset: string; rules: { id: string; version: number; dimension: string; title: string; summary: string }[] }>("/v1/rules").then(
    (res) => {
      clear(rules);
      rules.append(table(["Rule", "Dimension", "Title", "What it reports"], res.rules.map((r) => h("tr", {}, h("td", { class: "mono" }, `${r.id} v${r.version}`), h("td", {}, r.dimension), h("td", {}, r.title), h("td", {}, r.summary))), `Ruleset ${res.ruleset}`, ""));
    },
    (e) => {
      clear(rules);
      rules.append(errorBox(e));
    },
  );
  return page(
    h("h1", { style: "font-size:30px" }, "Build on the same evidence"),
    h("p", { class: "lede muted", style: "margin:10px 0 6px" }, `The engine behind this site is open source and has no dependencies. Run it locally with your own RPC provider, or call this read-only API. Engine ${ctx.caps.engine.version}, ruleset ${ctx.caps.engine.ruleset}.`),
    block("Command line", null, h("pre", {}, `git clone ${REPO_URL}.git && cd qshift\n` + "node scripts/link-workspace.mjs          # or: pnpm install\nnode apps/cli/src/main.ts scan <address> --cluster mainnet-beta --out report.json\nnode apps/cli/src/main.ts verify report.json\nnode apps/cli/src/main.ts rules"),
      h("p", { class: "small muted" }, "Needs Node 22.18 or newer. No account, no API key. The CLI never reads or asks for a key.")),
    block("HTTP API", site.staticMode ? "when self-hosted" : "read-only, no key needed for low volume", routes, site.staticMode ? null : h("p", { class: "small muted", style: "margin-top:8px" }, "Contract: ", h("a", { href: "/openapi.json" }, "/openapi.json"), ". No endpoint builds, signs or submits a transaction. The server does not accept RPC URLs from clients.")),
    block("Rules", "the complete public rule set", rules),
  );
}
