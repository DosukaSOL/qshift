/**
 * End-to-end check of the static website in a real browser.
 *
 *   node scripts/e2e-site.ts                      # builds are served locally; RPC is mocked with synthetic accounts
 *   node scripts/e2e-site.ts --url https://…/     # the deployed site, real public RPC, real scans
 *
 * Exit codes: 0 ok, 1 a check failed, 3 (live mode only) the public RPC did not answer.
 * Playwright is a test-only tool: `npm i --no-save playwright` or set QSHIFT_PLAYWRIGHT_DIR.
 */
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(process.env.QSHIFT_PLAYWRIGHT_DIR ? join(process.env.QSHIFT_PLAYWRIGHT_DIR, "x.js") : import.meta.url);
const { chromium } = require("playwright") as typeof import("playwright");

const urlArg = process.argv.indexOf("--url");
const live = urlArg > 0;
const shots = join(root, "dist", "e2e");
mkdirSync(shots, { recursive: true });

const failures: string[] = [];
const notes: string[] = [];
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};

// --- local static server under /qshift/, like a GitHub project site ---------------
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".txt": "text/plain" };
let base = live ? process.argv[urlArg + 1]! : "";
let server: ReturnType<typeof createServer> | null = null;
if (!live) {
  const dist = join(root, "dist", "site");
  if (!existsSync(join(dist, "index.html"))) throw new Error("run `node scripts/build-site.ts` first");
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (!path.startsWith("/qshift/")) return void res.writeHead(404).end();
    const rel = normalize(path.slice("/qshift/".length) || "index.html");
    const file = join(dist, rel);
    if (rel.startsWith("..") || !file.startsWith(dist) || !existsSync(file)) return void res.writeHead(404, { "content-type": "text/html" }).end(readFileSync(join(dist, "404.html")));
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/qshift/`;
}

// --- targets --------------------------------------------------------------------
let mint: string, wallet: string, mintText: RegExp, adminText: RegExp;
// Second token, a multisig-held token and one of its signers: live = public mainnet mints, mock = fixtures.
let mint2 = "So11111111111111111111111111111111111111112", mintMs = "", signer = "", multisigAuthority = "";
let mock: ((body: { method: string; params: unknown[] }) => Promise<unknown>) | null = null;
/** Mock mode only: change the fixture chain between two checks. */
let mutate: ((what: "raise-threshold" | "outage" | "restore") => void) | null = null;
if (live) {
  mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"; // USDC
  wallet = "";
  mintText = /SPL Token mint/;
  adminText = /More of this token can be created/;
} else {
  const fx = await import("@qshift/test-fixtures");
  const core = await import("@qshift/core");
  const world = await fx.demoWorld();
  let adapter = new fx.FixtureRpcAdapter(world.accounts);
  let down = false;
  mutate = (what) => {
    if (what === "outage") down = true;
    else if (what === "restore") down = false;
    else {
      const changed = new Map(world.accounts);
      changed.set(world.a.multisig!, fx.account(core.PROGRAM_IDS.splToken, fx.encodeMultisig(3, [world.a.signer1!, world.a.signer2!, world.a.signer3!])));
      adapter = new fx.FixtureRpcAdapter(changed);
    }
  };
  mint = world.a.mintT22!;
  mint2 = world.a.mintRevoked!;
  mintMs = world.a.mintMultisig!;
  signer = world.a.signer1!;
  multisigAuthority = world.a.multisig!;
  wallet = world.a.alice!;
  mintText = /Token-2022 mint/;
  adminText = /move or burn holders’ tokens/i;
  const ui = (a: import("@qshift/core").RpcAccount | null) => (a === null ? null : { owner: a.owner, executable: a.executable, lamports: Number(a.lamports), data: [Buffer.from(a.data).toString("base64"), "base64"], space: a.space, rentEpoch: 0 });
  // Test harness only: synthetic accounts answered under the real mainnet genesis hash so the
  // site's chain-identity check passes. Nothing here is shipped in the website.
  mock = async ({ method, params }) => {
    if (down) throw new Error("fixture provider is down");
    const opts = { commitment: "finalized" as const, maxBytes: 8192, limit: 200 };
    if (method === "getGenesisHash") return core.GENESIS_HASHES["mainnet-beta"];
    if (method === "getMultipleAccounts") {
      const r = await adapter.getMultipleAccounts(params[0] as string[], opts);
      return { context: { slot: r.slot }, value: r.accounts.map(ui) };
    }
    if (method === "getTokenAccountsByOwner") {
      const r = await adapter.getTokenAccountsByOwner(params[0] as string, (params[1] as { programId: string }).programId, opts);
      return { context: { slot: r.slot }, value: r.accounts.map((x) => ({ pubkey: x.address, account: ui(x.account) })) };
    }
    throw new Error("unexpected method " + method);
  };
}

const browser = await chromium.launch();
const siteOrigin = new URL(base).origin;
const hosts = new Set<string>();
const problems: string[] = [];

async function open(viewport: { width: number; height: number }, colorScheme: "light" | "dark" = "light") {
  const ctx = await browser.newContext({ viewport, colorScheme });
  const page = await ctx.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.origin !== siteOrigin && u.protocol !== "blob:" && u.protocol !== "data:") hosts.add(u.host);
  });
  if (mock) {
    await page.route((u) => u.origin !== siteOrigin, async (route) => {
      const req = route.request();
      const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST, OPTIONS" };
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      const body = req.postDataJSON() as { id: number; method: string; params: unknown[] };
      try {
        return route.fulfill({ status: 200, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: body.id, result: await mock!(body) }) });
      } catch {
        return route.fulfill({ status: 200, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "not supported" } }) });
      }
    });
  }
  return { ctx, page };
}
const overflow = (page: import("playwright").Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const text = (page: import("playwright").Page) => page.evaluate(() => document.body.innerText);

try {
  // Home
  const d = await open({ width: 1360, height: 900 });
  await d.page.goto(base, { waitUntil: "networkidle" });
  check(/Is your Solana wallet ready/.test(await text(d.page)), "home renders in static mode");
  check((await d.page.getAttribute("html", "data-mode")) === "static", "page is the static build");
  check(/runs entirely in your browser/.test(await text(d.page)), "home says it runs in the browser");
  check((await d.page.locator("nav.modules a").count()) <= 4, "navigation has at most four choices");
  await d.page.screenshot({ path: join(shots, "home.png") });

  // Light / dark switch: both themes apply, and the choice survives a reload.
  const bg = () => d.page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await d.page.click('[data-theme-choice="dark"]');
  const darkBg = await bg();
  check((await d.page.getAttribute("html", "data-theme")) === "dark" && darkBg === "rgb(16, 14, 34)", `dark theme applies (${darkBg})`);
  check((await d.page.getAttribute('[data-theme-choice="dark"]', "aria-pressed")) === "true", "the switch shows dark as selected");
  await d.page.screenshot({ path: join(shots, "home-dark.png") });
  await d.page.reload({ waitUntil: "networkidle" });
  check((await bg()) === darkBg, "the dark choice survives a reload");
  await d.page.click('[data-theme-choice="auto"]');
  check((await d.page.getAttribute("html", "data-theme")) === null && (await d.page.evaluate(() => localStorage.getItem("qshift.theme"))) === null, "“Auto” returns to the device setting and forgets the saved choice");
  await d.page.click('[data-theme-choice="light"]');
  const lightBg = await bg();
  check(lightBg === "rgb(246, 245, 250)", `light theme applies (${lightBg})`);
  await d.page.screenshot({ path: join(shots, "home-light.png") });

  // Invalid input is explained, not scanned.
  await d.page.fill("input.addr", "BONK");
  await d.page.keyboard.press("Enter");
  check(/doesn’t look like a Solana address/.test(await text(d.page)), "a name or ticker is refused with an explanation");

  // Scan
  await d.page.goto(`${base}#/scan/mainnet-beta/${mint}`, { waitUntil: "domcontentloaded" });
  const outcome = await Promise.race([
    d.page.waitForSelector(".verdict", { timeout: 60_000 }).then(() => "report" as const),
    d.page.waitForSelector(".callout.bad", { timeout: 60_000 }).then(() => "error" as const),
  ]).catch(() => "timeout" as const);
  if (outcome !== "report") {
    const msg = (await text(d.page)).slice(0, 400).replace(/\s+/g, " ");
    if (live) {
      notes.push(`scan did not complete (${outcome}): ${msg}`);
      console.log(`UNREACHABLE scan of ${mint}: ${msg}`);
      console.log(`third-party hosts contacted: ${[...hosts].join(", ") || "none"}`);
      console.log(`console problems: ${problems.slice(0, 5).join(" | ") || "none"}`);
      await d.page.screenshot({ path: join(shots, "scan-unreachable.png") });
      process.exitCode = 3;
      throw new Error("unreachable");
    }
    check(false, `scan completes (${outcome}): ${msg}`);
  } else {
    const t = await text(d.page);
    check(/Can more be created\?/.test(t) && /Do I need to migrate\?/.test(t), "the answer comes first, as plain questions");
    check(adminText.test(t), "the main thing to know is stated in plain words");
    check(!/Classical authorization|QS-[A-Z]+-\d/.test(t), "no jargon before the technical section is opened");
    check((await d.page.locator(".verdict .status-icon").count()) === 1 && (await d.page.locator(".answer .status-icon").count()) >= 3, "status symbols are shown with every answer");
    await d.page.screenshot({ path: join(shots, "report.png") });
    await d.page.locator(".notes button").first().click();
    const t2 = await text(d.page);
    check(/What you can do/.test(t2) && mintText.test(t2), "“See the evidence” opens the technical details at that finding");
    check(/Classical authorization observed|Mixed dependencies|Unknown/.test(t2), "the technical section shows the status label");
    await d.page.screenshot({ path: join(shots, "report-full.png"), fullPage: true });

    // Verify, from the report
    await d.page.click("text=Verify this report");
    await d.page.waitForSelector(".checks", { timeout: 30_000 });
    check(/Local replay passed/.test(await text(d.page)), "the report verifies by local replay in the browser");
    await d.page.screenshot({ path: join(shots, "verify.png") });
    await d.page.click("text=Compare with live state");
    await d.page.waitForFunction(() => /No differences|State differs/.test(document.body.innerText), undefined, { timeout: 60_000 }).catch(() => {});
    check(/No differences|State differs/.test(await text(d.page)), "live comparison runs in the browser");

    // Migrate
    await d.page.goto(`${base}#/migrate/mainnet-beta/${mint}`, { waitUntil: "domcontentloaded" });
    await d.page.waitForSelector("text=Who holds what", { timeout: 60_000 });
    check(/Waiting on protocol|Planned/.test(await text(d.page)), "migration plan renders");
    await d.page.screenshot({ path: join(shots, "migrate.png"), fullPage: true });
  }

  // QS-004: switching network on a result page moves to the same address on that network,
  // and the address bar, the selector and the saved choice stay in agreement.
  await d.page.goto(`${base}#/scan/mainnet-beta/${mint}`, { waitUntil: "domcontentloaded" });
  await d.page.waitForSelector(".verdict, .callout.bad", { timeout: 60_000 }).catch(() => {});
  await d.page.selectOption('select[aria-label="Network"]', "devnet");
  await d.page.waitForFunction(() => location.hash.includes("/devnet/"), undefined, { timeout: 5000 }).catch(() => {});
  check(d.page.url().includes(`#/scan/devnet/${mint}`), "changing network navigates to the same address on that network");
  await d.page.goBack();
  await d.page.waitForFunction(() => location.hash.includes("/mainnet-beta/"), undefined, { timeout: 5000 }).catch(() => {});
  check((await d.page.inputValue('select[aria-label="Network"]')) === "mainnet-beta", "going back restores the network selector");
  await d.page.reload({ waitUntil: "domcontentloaded" });
  await d.page.waitForSelector('select[aria-label="Network"]');
  check((await d.page.inputValue('select[aria-label="Network"]')) === "mainnet-beta" && d.page.url().includes("/mainnet-beta/"), "after a reload the selector and the address bar still agree");

  // QS-006: a report link opened where the report does not exist explains why.
  await d.page.goto(`${base}#/verify/${"0".repeat(64)}`, { waitUntil: "domcontentloaded" });
  await d.page.waitForFunction(() => /isn’t in this tab/.test(document.body.innerText), undefined, { timeout: 10_000 }).catch(() => {});
  check(/never uploads them/.test(await text(d.page)), "a report link from another tab explains that reports stay local");

  // QS-013: static-mode links, active state and history.
  await d.page.goto(base, { waitUntil: "networkidle" });
  await d.page.click('nav.modules a:has-text("Learn")');
  await d.page.waitForFunction(() => location.hash === "#/learn");
  check((await d.page.getAttribute('nav.modules a:has-text("Learn")', "aria-current")) === "page", "the current page is marked in the navigation");
  check((await d.page.getAttribute('nav.modules a:has-text("Learn")', "href")) === "#/learn", "links are real hash links, so they open in a new tab too");
  await d.page.goBack();
  await d.page.waitForFunction(() => location.hash === "" || location.hash === "#/");
  check(/Is your Solana wallet ready/.test(await text(d.page)), "the back button returns to the previous page");

  // Tools: Compare, Blast Radius, Lab.
  await d.page.goto(`${base}#/compare/mainnet-beta/${mint},${mint2}`, { waitUntil: "domcontentloaded" });
  await d.page.waitForSelector("table.compare", { timeout: 90_000 }).catch(() => {});
  const cmp = await text(d.page);
  check(/Can more be created\?/.test(cmp) && /Who can create more/.test(cmp) && /not a ranking/i.test(cmp), "compare shows the same questions for each token and says it is not a ranking");
  check((await d.page.locator("table.compare thead th a").count()) === 2 && (await d.page.locator("table.compare .status-icon").count()) >= 6, "compare has one column per token and a symbol in every answer");
  await d.page.screenshot({ path: join(shots, "compare.png") });
  await d.page.goto(`${base}#/compare`, { waitUntil: "domcontentloaded" });
  await d.page.fill("#compare-in", "BONK");
  await d.page.click('button:has-text("Compare")');
  check(/at least two token addresses|Not a Solana address/.test(await text(d.page)), "compare refuses names and tickers");
  if (mintMs) {
    // The multisig-held mint was not scanned yet: the lookup must say what it searched and find nothing…
    await d.page.goto(`${base}#/blast/mainnet-beta/${signer}`, { waitUntil: "domcontentloaded" });
    await d.page.waitForFunction(() => /What was searched/.test(document.body.innerText), undefined, { timeout: 10_000 }).catch(() => {});
    check(/Nothing found/.test(await text(d.page)) && /not a search of all of Solana/.test(await text(d.page)), "blast radius states its search scope and does not overclaim");
    // …and after adding that token, show the signer as one member of 2-of-3, not as sole controller.
    await d.page.fill("#blast-more", mintMs);
    await d.page.click('button:has-text("Look up")');
    await d.page.waitForFunction(() => /Only with others \(2 of 3\)/.test(document.body.innerText), undefined, { timeout: 60_000 }).catch(() => {});
    const blast = await text(d.page);
    check(/Only with others \(2 of 3\)/.test(blast) && !/\bAlone\b/.test(blast.split("What was searched")[0]!.split("Look up").pop()!), "a 2-of-3 member is shown as needing others, never as acting alone");
    await d.page.goto(`${base}#/lab/mainnet-beta/${mintMs}`, { waitUntil: "domcontentloaded" });
    await d.page.waitForSelector("#lab-kind", { timeout: 60_000 });
    await d.page.click('button:has-text("Run what-if")');
    await d.page.waitForFunction(() => /Simulated\./.test(document.body.innerText));
    check(/Simulated\./.test(await text(d.page)) && /3 of 3 signers are assumed compromised and 2 are required/.test(await text(d.page)), "lab marks results as simulated; a multisig of ordinary keys falls in the quantum what-if");
    await d.page.selectOption("#lab-kind", "signers-compromised");
    await d.page.locator('label.check input').first().check();
    await d.page.click('button:has-text("Run what-if")');
    await d.page.waitForFunction(() => /1 of 3 signers are assumed compromised; 2 are required/.test(document.body.innerText), undefined, { timeout: 5000 }).catch(() => {});
    check(/1 of 3 signers are assumed compromised; 2 are required/.test(await text(d.page)), "lab: one stolen key of a 2-of-3 does not give control");
    await d.page.screenshot({ path: join(shots, "lab.png"), fullPage: true });
    await d.page.goto(`${base}#/advanced`, { waitUntil: "domcontentloaded" });
    await d.page.waitForSelector("section.block");
    await d.page.screenshot({ path: join(shots, "tools.png"), fullPage: true });
    // Watch: first check is saved; a later change in who controls the token is reported; an outage is not a change.
    await d.page.goto(`${base}#/watch`, { waitUntil: "domcontentloaded" });
    check(/no background alerts/i.test(await text(d.page)), "watch says plainly that there are no background alerts");
    await d.page.fill("#watch-in", mintMs);
    await d.page.click('button:has-text("Watch")');
    await d.page.waitForFunction(() => /First check saved/.test(document.body.innerText), undefined, { timeout: 60_000 }).catch(() => {});
    check(/First check saved/.test(await text(d.page)), "watch saves a first observation");
    mutate?.("raise-threshold");
    await d.page.click('button:has-text("Check all now")');
    await d.page.waitForFunction(() => /1 change in who controls this/.test(document.body.innerText), undefined, { timeout: 60_000 }).catch(() => {});
    check(/Changed hands: the power to create new supply moved from 2-of-3 multisig/.test(await text(d.page)) && /to 3-of-3 multisig/.test(await text(d.page)), "watch reports the exact before and after when a multisig threshold changes");
    mutate?.("outage");
    await d.page.click('button:has-text("Check all now")');
    await d.page.waitForFunction(() => /Couldn’t check/.test(document.body.innerText), undefined, { timeout: 90_000 }).catch(() => {});
    check(/Couldn’t check/.test(await text(d.page)) && /Changes found/.test(await text(d.page)), "a data-source outage is shown as “couldn’t check”, never as a change, and the earlier finding is kept");
    mutate?.("restore");
    await d.page.reload({ waitUntil: "domcontentloaded" });
    await d.page.waitForFunction(() => /No change in who controls this|1 change/.test(document.body.innerText), undefined, { timeout: 60_000 }).catch(() => {});
    check((await d.page.locator("ul.notes > li").count()) === 1, "the watchlist survives a reload");
    await d.page.click('button:has-text("Delete the whole list")');
    check((await d.page.evaluate(() => localStorage.getItem("qshift.watch.v1"))) === null, "deleting the list removes it from the browser");
    void multisigAuthority;
  }

  // Informational pages
  for (const [route, expect] of [["learn", /in plain words/], ["pulse", /Milestones/], ["advanced", /Compare tokens/], ["developers", /engine runs in your browser/], ["wallet", /Signing is off/], ["data-source", /has no server/]] as const) {
    await d.page.goto(`${base}#/${route}`, { waitUntil: "networkidle" });
    check(expect.test(await text(d.page)), `${route} page renders`);
    if (route === "learn" || route === "pulse") await d.page.screenshot({ path: join(shots, `${route}.png`), fullPage: true });
  }
  await d.page.fill("#rpc-devnet", "http://insecure.example");
  await d.page.locator("#rpc-devnet").locator("xpath=..").locator("text=Save").click();
  check(/HTTPS/.test(await text(d.page)), "a non-HTTPS endpoint is refused");

  // Launch validator
  await d.page.goto(`${base}#/launch`, { waitUntil: "networkidle" });
  await d.page.fill("#mintauth", "11111111111111111111111111111111");
  await d.page.check("#revokemint");
  await d.page.click("button[type=submit]");
  await d.page.waitForSelector(".callout");
  check(/Irreversible/.test(await text(d.page)), "launch check flags the irreversible step");

  // Reload on a deep link keeps the page (hash routing, no server rewrites).
  await d.page.goto(`${base}#/learn`);
  await d.page.reload({ waitUntil: "networkidle" });
  check(/in plain words/.test(await text(d.page)), "deep links survive a reload");
  await d.ctx.close();

  // Phone, dark
  const m = await open({ width: 390, height: 844 }, "dark");
  for (const route of ["", "#/learn", wallet ? `#/wallet/mainnet-beta/${wallet}` : `#/scan/mainnet-beta/${mint}`]) {
    await m.page.goto(base + route, { waitUntil: "networkidle" });
    if (route.includes("mainnet")) await m.page.waitForSelector(".verdict, .callout.bad", { timeout: 60_000 }).catch(() => {});
    check((await overflow(m.page)) <= 1, `no sideways scrolling on a phone: ${route || "home"}`);
  }
  if (wallet) {
    // Portfolio: each token the wallet holds is checked once and gets its own symbol.
    await m.page.click('button:has-text("Check these")');
    await m.page.waitForFunction(() => document.querySelectorAll(".notes.tokens li").length === 3, undefined, { timeout: 60_000 }).catch(() => {});
    const tones = await m.page.evaluate(() => [...document.querySelectorAll(".notes.tokens li")].map((li) => li.className).sort());
    check(JSON.stringify(tones) === JSON.stringify(["danger", "look", "ok"]), `each held token gets its own verdict (${tones.join(", ")})`);
    check((await overflow(m.page)) <= 1, "no sideways scrolling after the token check");
    const wt = await text(m.page);
    check(/Do I need to migrate now\?/.test(wt) && /Is anything wrong right now\?/.test(wt) && /What it holds/.test(wt), "a wallet gets direct answers and its holdings");
  }
  const anim = await m.page.evaluate(() => getComputedStyle(document.body, "::before").animationName);
  check(anim === "drift-a", "background animation is running");
  await m.page.screenshot({ path: join(shots, "phone.png"), fullPage: true });
  await m.ctx.close();

  // Layout matrix (mock mode): four screen sizes in both themes, checked for sideways
  // overflow and for boxes in a row sharing the same top edge and height.
  if (!live && wallet) {
    for (const [w, hgt] of [[390, 844], [768, 1024], [1440, 900], [1920, 1080]] as const) {
      for (const scheme of ["light", "dark"] as const) {
        const v = await open({ width: w, height: hgt }, scheme);
        await v.page.goto(`${base}#/wallet/mainnet-beta/${wallet}`, { waitUntil: "domcontentloaded" });
        await v.page.waitForSelector(".verdict", { timeout: 30_000 });
        const geo = await v.page.evaluate(() => {
          const rows = new Map<number, number[]>();
          for (const el of document.querySelectorAll(".answers .answer")) {
            const r = el.getBoundingClientRect();
            rows.set(Math.round(r.top), [...(rows.get(Math.round(r.top)) ?? []), Math.round(r.height)]);
          }
          const left = (sel: string) => Math.round(document.querySelector(sel)!.getBoundingClientRect().left);
          return { ragged: [...rows.values()].some((hs) => new Set(hs).size > 1), edges: [left(".verdict"), left(".answers"), left("section.block"), left(".tech")] };
        });
        check((await overflow(v.page)) <= 1 && !geo.ragged && new Set(geo.edges).size === 1, `${w}×${hgt} ${scheme}: no overflow, tiles in a row are equal height, sections share one left edge`);
        await v.page.screenshot({ path: join(shots, `matrix-${w}-${scheme}.png`) });
        await v.ctx.close();
      }
    }
  }

  check(problems.length === 0, `no console errors${problems.length ? ": " + problems.slice(0, 3).join(" | ") : ""}`);
  console.log(`third-party hosts contacted: ${[...hosts].join(", ") || "none"}`);
  if (!live) check([...hosts].every((h) => /publicnode\.com$|solana\.com$/.test(h)), "only RPC hosts are contacted besides the site itself");
} catch (e) {
  if (!(e instanceof Error && e.message === "unreachable")) {
    failures.push("crashed: " + (e instanceof Error ? e.message : String(e)));
    console.log("FAIL crashed:", e);
  }
} finally {
  await browser.close();
  server?.close();
}
if (failures.length) process.exitCode = 1;
console.log(`\ne2e ${live ? "(live)" : "(mock RPC)"}: ${failures.length ? failures.length + " failed" : process.exitCode === 3 ? "public RPC unreachable" : "all checks passed"}`);
