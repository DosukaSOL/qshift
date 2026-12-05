/**
 * Informational views: the plain-language explainer and the data-source settings.
 */
import type { ClusterId } from "@qshift/schemas";
import { h, labelChip, site } from "./dom.ts";
import type { Ctx, Source } from "./views.ts";

export const REPO_URL = "https://github.com/DosukaSOL/qshift";

/** Long-standing public mainnet accounts, each confirmed by the project's live smoke test. */
export const EXAMPLES: { label: string; address: string }[] = [
  { label: "USDC (token)", address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
  { label: "PayPal USD (Token-2022)", address: "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo" },
  { label: "Wrapped SOL (token)", address: "So11111111111111111111111111111111111111112" },
  { label: "Token-2022 (program)", address: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" },
];

export function exampleLinks(ctx: Ctx): HTMLElement | null {
  if (ctx.cluster !== "mainnet-beta") return null;
  return h("p", { class: "examples" }, h("span", { class: "muted" }, "Try an example: "), EXAMPLES.flatMap((e, i) => [i ? h("span", { class: "muted" }, " · ") : null, h("a", { href: `/scan/mainnet-beta/${e.address}`, "data-link": true }, e.label)]));
}

function cite(ctx: Ctx, id: string): HTMLElement | null {
  const s: Source | undefined = ctx.caps.sources.find((x) => x.id === id);
  return s ? h("span", { class: "small muted" }, " (", h("a", { href: s.url, rel: "noopener noreferrer", target: "_blank" }, s.publisher), s.published ? `, ${s.published}` : "", ")") : null;
}

function qa(q: string, ...a: (Node | string | null)[]): HTMLElement {
  return h("details", { class: "qa" }, h("summary", {}, q), h("div", {}, ...a));
}

export function faq(ctx: Ctx): HTMLElement {
  return h("div", { class: "faq" },
    qa("Do I need to do anything right now?", h("p", {}, "No. The Solana Foundation says asset owners need to take no action today.", cite(ctx, "sf-pq-announcement"), " QSHIFT will never tell you to move funds. Be wary of anyone who does.")),
    qa("Does QSHIFT need my wallet, seed phrase or a signature?", h("p", {}, "Never. You paste a public address. There is no “connect wallet” button and nothing to sign. If a site calling itself QSHIFT asks for any of those, it is not QSHIFT.")),
    qa("What does “classical authorization” mean? Is that bad?", h("p", {}, "It means the role is used with an Ed25519 signature, which is how every Solana account works today. It is only a concern if a quantum computer able to break Ed25519 is built. It is not a sign of theft or of a mistake.")),
    qa("Is a token “quantum-safe” if its mint authority is revoked?", h("p", {}, "No. Revoking an authority removes an admin power. Holders’ own accounts are still authorized the classical way. QSHIFT never certifies anything as quantum-safe.")),
    qa("Where does the data come from, and can I check it?", h("p", {}, site.staticMode ? "Your browser reads public account data directly from a Solana RPC endpoint; QSHIFT has no server in between. " : "The server reads public account data from a Solana RPC endpoint. ", "Every report carries the exact bytes it was computed from, so you can download it and replay the rules yourself under Verify.")),
  );
}

export function learnView(ctx: Ctx): HTMLElement {
  const term = (name: string, text: string) => h("div", { class: "panel" }, h("h3", {}, name), h("p", { class: "muted small", style: "margin:6px 0 0" }, text));
  return h("div", { class: "page prose" },
    h("h1", { style: "font-size:30px" }, "The post-quantum transition, in plain words"),
    h("p", { class: "lede muted", style: "margin:10px 0 6px" }, "What is changing on Solana, what it means for you, and how QSHIFT fits in. Five minutes, no cryptography degree needed."),

    h("section", { class: "block" }, h("h2", {}, "What is the concern?"),
      h("p", {}, "Every Solana account is controlled by a key pair. You prove you own an account by signing with the private key; everyone else checks the signature with the public key. The signature scheme is called Ed25519."),
      h("p", {}, "Ed25519 is safe against today’s computers. A large enough quantum computer could, in theory, work out a private key from a public key. No such machine exists today. The work happening now is preparation, done early on purpose.")),

    h("section", { class: "block" }, h("h2", {}, "What is Solana doing about it?"),
      h("p", {}, "On 3 December 2026 the Solana Foundation published a roadmap with two tracks.", cite(ctx, "sf-pq-announcement")),
      h("div", { class: "cols" },
        term("Recovery keys for assets", "A new native program would let you pre-register backup keys that use post-quantum signature schemes. If Ed25519 were ever broken, the network could switch to a key you still hold. Target: first quarter of 2027, with 31 March 2027 for mainnet."),
        term("Quantumglow for consensus", "Validators agree on blocks with a different signature scheme (BLS12-381). Quantumglow replaces it with a hash-based one. Target: end of 2027. This track does not need anything from asset owners."),
        term("Proof of key ownership", "Ed25519-PoKoS lets an owner prove they hold the seed behind a key even after a curve break. It covers keys made from a seed phrase; the path for keys imported without one is still to be detailed.")),
      h("p", { class: "small muted", style: "margin-top:10px" }, "These are goals stated by their authors, not promises. None of it is active yet, and QSHIFT enables nothing until it is live on-chain and verified.")),

    h("section", { class: "block" }, h("h2", {}, "What does QSHIFT do?"),
      h("p", {}, "It answers one practical question: for this token, wallet or program, who can act on it, and how is each of those parties authorized?"),
      h("div", { class: "cols" },
        term("It reads", "Public account data for the address you paste and the accounts it points to: authorities, delegates, multisig signers, upgrade keys."),
        term("It explains", "Each power in plain language, with the exact account field it was read from and what QSHIFT could not determine."),
        term("It lets you check", "A report carries its own evidence. Anyone can replay the public rules against it and get the same answer.")),
      h("p", { style: "margin-top:12px" }, "The status you will see on a report is one of these:"),
      h("div", { class: "tablewrap" }, h("table", {}, h("tbody", {},
        h("tr", {}, h("td", {}, labelChip("classical-authorization-observed")), h("td", {}, "The role is used with an ordinary Ed25519 signature. Normal today; relevant only if such signatures are ever broken.")),
        h("tr", {}, h("td", {}, labelChip("mixed-dependencies")), h("td", {}, "Some roles are classical and others could not be fully traced.")),
        h("tr", {}, h("td", {}, labelChip("unknown")), h("td", {}, "Not enough evidence, for example a role held by a program whose signers cannot be read from the address. Unknown is never rounded up to “fine”.")),
        h("tr", {}, h("td", {}, labelChip("not-applicable")), h("td", {}, "There is no such role, for example an authority that was revoked. Not a security claim.")))))),

    h("section", { class: "block" }, h("h2", {}, "Words you will meet"),
      h("div", { class: "cols" },
        term("Authority", "An address allowed to do something to an asset, such as create more of a token."),
        term("Mint authority", "Can create new tokens. If it is revoked, supply is fixed."),
        term("Freeze authority", "Can freeze a holder’s token account so it cannot transfer."),
        term("Permanent delegate", "A Token-2022 feature: an address that can move or burn tokens from any holder."),
        term("Multisig", "A role that needs several signers, for example 2 of 3. Several classical signers are still classical."),
        term("Program-controlled address", "An address with no private key. A program acts for it, so it is as strong as that program’s signers."),
        term("Upgrade authority", "Can replace a program’s code."),
        term("RPC endpoint", "The server your browser asks for account data. It sees which accounts are requested."),
        term("Evidence manifest", "The downloadable file behind a report: account bytes, slots, rule versions, findings and a digest."))),

    h("section", { class: "block" }, h("h2", {}, "Common questions"), faq(ctx)),
    h("p", { style: "margin-top:22px" }, h("a", { class: "btn", href: "/scan", "data-link": true }, "Scan an address"), " ", h("a", { class: "btn", href: "/pulse", "data-link": true }, "See the timeline and sources")),
  );
}

export function advancedView(ctx: Ctx): HTMLElement {
  type Tool = [href: string | null, name: string, text: string, status?: string];
  const families: [string, string, Tool[]][] = [
    ["Intelligence", "Understand who controls a token or program.", [
      ["/compare", "Compare tokens", "Two to five tokens side by side: who can mint, freeze or move holders’ tokens."],
      ["/blast", "Blast radius", "Every power one key holds across the reports you have made: alone, or only with other signers."],
      ["/lab", "Lab", "What-if scenarios: a stolen key, a changed multisig, or broken signatures. Simulated, never sent."],
      ["/verify", "Verify a report", "Re-run the public rules against a downloaded report, in your browser, and compare it with live state."],
      ["/pulse", "Timeline and sources", "Protocol milestones and capability state, each with its source."],
    ]],
    ["Protection", "Keep an eye on what you hold.", [
      ["/wallet", "Portfolio (watch-only)", "See what an address holds and check each token, with no keys and no signing."],
      ["/watch", "Watch", "A list kept in this browser. See whether who controls a token has changed since you last looked. No background alerts."],
      [null, "Guard", "Read a transaction before you sign it.", "Not built yet"],
    ]],
    ["Transition", "Prepare for Solana’s quantum-proof upgrade.", [
      ["/migrate", "Migration plan", "A read-only checklist for an address: what to prepare now and what waits for Solana’s upgrade."],
      ["/launch", "Launch check", "Check a token’s settings before you create it. A dry run; nothing is created."],
    ]],
    ["Settings and developers", "", [
      ["/data-source", "Data source", "Choose which Solana endpoint your browser reads from."],
      ["/developers", "Developers", "Command line, HTTP API, the rule set and the open-source engine."],
    ]],
  ];
  const card = ([href, name, text, status]: Tool) =>
    href
      ? h("a", { class: "panel", href, "data-link": true, style: "text-decoration:none;color:inherit" }, h("h3", {}, name), h("p", { class: "muted small", style: "margin:6px 0 0" }, text))
      : h("div", { class: "panel flat", "aria-disabled": "true" }, h("h3", { class: "muted" }, name), h("p", { class: "muted small", style: "margin:6px 0 0" }, text), h("p", { class: "small", style: "margin:8px 0 0" }, h("span", { class: "pill" }, status ?? "Not built yet")));
  return h("div", { class: "page" },
    h("h1", { style: "font-size:30px" }, "Tools"),
    h("p", { class: "lede muted", style: "margin:10px 0 8px" }, "For traders, developers, auditors and project teams. Everything here is read-only and runs in your browser. If you just want to know whether your wallet is fine, use Check."),
    families.map(([name, lede, tools]) => h("section", { class: "block" }, h("h2", {}, name, lede ? h("span", { class: "small muted", style: "font-weight:500" }, lede) : null), h("div", { class: "cols" }, tools.map(card)))),
    h("p", { class: "small muted", style: "margin-top:20px" }, `Engine ${ctx.caps.engine.version}, ruleset ${ctx.caps.engine.ruleset}.`),
  );
}

export function dataSourceView(ctx: Ctx): HTMLElement {
  if (!site.staticMode) {
    return h("div", { class: "page" }, h("h1", { style: "font-size:30px" }, "Data source"), h("p", { class: "lede muted", style: "margin-top:10px" }, "This server reads chain data through RPC endpoints set by its operator. Clients cannot change them."));
  }
  const out = h("div", { "aria-live": "polite" });
  const rows = (["mainnet-beta", "devnet", "testnet"] as ClusterId[]).map((cluster) => {
    const input = h("input", { type: "text", id: `rpc-${cluster}`, class: "addr", placeholder: "https://your-provider.example/…", autocomplete: "off", spellcheck: "false" });
    const keep = h("input", { type: "checkbox", id: `keep-${cluster}` });
    const status = h("p", { class: "hint" }, "Loading…");
    const refresh = async () => {
      const local = await import("./local.ts");
      const custom = local.customEndpoint(cluster);
      input.value = custom?.url ?? "";
      keep.checked = custom?.remembered ?? false;
      status.textContent = custom
        ? custom.remembered ? "Using your endpoint. Remembered on this device." : "Using your endpoint for this tab only. It is forgotten when you close the tab."
        : `Using public endpoints: ${local.PUBLIC_ENDPOINTS[cluster]!.map((u) => new URL(u).host).join(", then ")}.`;
    };
    void refresh();
    const save = async (value: string) => {
      const local = await import("./local.ts");
      try {
        local.setCustomEndpoint(cluster, value, keep.checked);
        out.textContent = value ? `Saved for ${cluster}.` : `Reset ${cluster} to the public endpoints.`;
        await refresh();
      } catch (e) {
        out.textContent = e instanceof Error ? e.message : "That endpoint was not accepted.";
      }
    };
    return h("div", { class: "field" }, h("label", { for: `rpc-${cluster}` }, cluster),
      h("div", { class: "search" }, input, h("button", { type: "button", onclick: () => void save(input.value) }, "Save"), h("button", { type: "button", class: "quiet", onclick: () => void save("") }, "Use public")),
      h("label", { for: `keep-${cluster}`, class: "check" }, keep, h("span", {}, "Remember on this device (stored in this browser; don’t do this for an address that contains a key on a shared computer)")),
      status);
  });
  return h("div", { class: "page" },
    h("h1", { style: "font-size:30px" }, "Data source"),
    h("p", { class: "lede muted", style: "margin:10px 0 18px" }, "This site has no server. Your browser asks a Solana RPC endpoint for public account data, and everything else happens on your device."),
    h("div", { class: "grid2" },
      h("div", {}, ...rows, h("p", { class: "callout", role: "status" }, out, " ")),
      h("aside", { class: "panel" }, h("h3", {}, "Good to know"),
        h("ul", { class: "small", style: "padding-left:18px" },
          h("li", {}, "The endpoint’s operator can see your IP address and which accounts you look up. QSHIFT cannot, because it has no server here."),
          h("li", {}, "Public endpoints are shared and rate-limited. If scans fail, wait a moment or use your own provider."),
          h("li", {}, "Only HTTPS endpoints are accepted. Your endpoint is kept for this tab only unless you tick “Remember”. Prefer an endpoint without a key in its address."),
          h("li", {}, "When you set your own endpoint, QSHIFT uses only that one and never falls back to a public endpoint."),
          h("li", {}, "QSHIFT only ever sends read requests. It cannot send a transaction.")))),
    h("p", { class: "small muted", style: "margin-top:16px" }, `Engine ${ctx.caps.engine.version}, ruleset ${ctx.caps.engine.ruleset}.`),
  );
}
