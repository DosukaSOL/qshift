/**
 * App shell and client-side router. One origin, no third-party scripts, no wallet
 * adapter, no analytics. The only thing stored in the browser is the theme and the
 * last selected cluster.
 */
import { CLUSTERS, type ClusterId } from "@qshift/schemas";
import { api, clear, currentPath, errorBox, h, looksLikeAddress, mark, site } from "./dom.ts";
import { REPO_URL, advancedView, dataSourceView, learnView } from "./info.ts";
import { blastView, compareView, labView, watchView } from "./tools.ts";
import { developersView, homeView, launchView, migrateView, pulseView, reportView, scanLanding, verifyView, walletLanding, type Capabilities, type Ctx } from "./views.ts";

const main = document.getElementById("main")!;
const top = document.getElementById("top")!;
const banner = document.getElementById("banner")!;

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: preference simply is not remembered */
  }
}

function applyTheme(theme: string | null): void {
  if (theme === "light" || theme === "dark") document.documentElement.setAttribute("data-theme", theme);
  else document.documentElement.removeAttribute("data-theme");
}
applyTheme(stored("qshift.theme"));

const MODULES: [string, string][] = [["/scan", "Check"], ["/learn", "Learn"], ["/pulse", "Timeline"], ["/advanced", "Advanced"]];
const ADVANCED = new Set(["migrate", "verify", "launch", "developers", "data-source", "advanced", "compare", "blast", "lab", "watch"]);
const CHECK = new Set(["scan", "wallet"]);

function isCluster(v: string | undefined): v is ClusterId {
  return v !== undefined && (CLUSTERS as readonly string[]).includes(v);
}

async function start(): Promise<void> {
  let caps: Capabilities;
  try {
    caps = await api<Capabilities>("/v1/capabilities");
  } catch (e) {
    main.append(h("div", { class: "page" }, errorBox(e, () => location.reload())));
    return;
  }
  const available = caps.capabilities.map((c) => c.cluster).filter((c) => caps.clustersConfigured.includes(c));
  const saved = stored("qshift.cluster") ?? undefined;
  const ctx: Ctx = {
    caps,
    cluster: isCluster(saved) && available.includes(saved) ? saved : caps.fixtureMode && available.includes("localnet") && !available.includes("mainnet-beta") ? "localnet" : (available[0] ?? "mainnet-beta"),
    go: (path) => {
      if (site.staticMode) {
        if (location.hash === "#" + path) render();
        else location.hash = path;
        return;
      }
      history.pushState(null, "", path);
      render();
    },
  };
  if (caps.fixtureMode) banner.textContent = "Fixture mode: the “localnet” cluster serves synthetic test data, not on-chain state.";

  const clusterSelect = h("select", { "aria-label": "Network", title: "Network" }, available.map((c) => h("option", { value: c }, c === "localnet" ? "Local (test data)" : c === "mainnet-beta" ? "Mainnet" : c === "devnet" ? "Devnet" : "Testnet")));
  clusterSelect.value = ctx.cluster;
  clusterSelect.addEventListener("change", () => {
    if (isCluster(clusterSelect.value)) {
      ctx.cluster = clusterSelect.value;
      store("qshift.cluster", ctx.cluster);
      // If the page is about an address on a network, switching network moves to the
      // same address on the chosen network, so the URL and the selector always agree.
      const seg = currentPath().split("/").filter(Boolean);
      if (seg.length >= 3 && isCluster(seg[1])) ctx.go(`/${seg[0]}/${ctx.cluster}/${seg.slice(2).join("/")}`);
      else render();
    }
  });
  // Light / Dark switch. Until one is chosen the page follows the device setting.
  const icon = (d: string): SVGSVGElement => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", d);
    svg.append(p);
    return svg;
  };
  const SUN = "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0-5 1 3h-2zm0 20-1-3h2zM2 12l3-1v2zm20 0-3 1v-2zM4.9 4.9l2.9 1.4-1.5 1.5zm14.2 14.2-2.9-1.4 1.5-1.5zM4.9 19.1l1.4-2.9 1.5 1.5zM19.1 4.9l-1.4 2.9-1.5-1.5z";
  const MOON = "M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z";
  const AUTO = "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 2v14a7 7 0 0 1 0-14z";
  const autoBtn = h("button", { type: "button", "data-theme-choice": "auto", title: "Follow this device’s setting" }, icon(AUTO), h("span", {}, "Auto"));
  const lightBtn = h("button", { type: "button", "data-theme-choice": "light" }, icon(SUN), h("span", {}, "Light"));
  const darkBtn = h("button", { type: "button", "data-theme-choice": "dark" }, icon(MOON), h("span", {}, "Dark"));
  const themeButton = h("div", { class: "seg", role: "group", "aria-label": "Colour theme" }, autoBtn, lightBtn, darkBtn);
  const showTheme = () => {
    const set = document.documentElement.getAttribute("data-theme");
    const chosen = set === "light" || set === "dark" ? set : "auto";
    autoBtn.setAttribute("aria-pressed", String(chosen === "auto"));
    lightBtn.setAttribute("aria-pressed", String(chosen === "light"));
    darkBtn.setAttribute("aria-pressed", String(chosen === "dark"));
    const shown = chosen === "auto" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : chosen;
    document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", shown);
  };
  for (const [btn, choice] of [[autoBtn, null], [lightBtn, "light"], [darkBtn, "dark"]] as const) {
    btn.addEventListener("click", () => {
      applyTheme(choice);
      if (choice) store("qshift.theme", choice);
      else {
        try {
          localStorage.removeItem("qshift.theme");
        } catch {
          /* storage unavailable: nothing was saved either */
        }
      }
      showTheme();
    });
  }
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", showTheme);
  showTheme();
  const nav = h("nav", { class: "modules", "aria-label": "Modules" }, MODULES.map(([href, name]) => h("a", { href, "data-link": true }, name)));
  top.append(h("div", { class: "top-row" }, h("a", { class: "brand", href: "/", "data-link": true, "aria-label": "QSHIFT home" }, mark(), "QSHIFT"), nav, h("div", { class: "top-tools" }, clusterSelect, themeButton)));

  function render(): void {
    const seg = currentPath().split("/").filter(Boolean);
    const [mod, a, b] = seg;
    for (const link of nav.querySelectorAll("a")) {
      const target = (link.getAttribute("href") ?? "").replace(/^#/, "");
      if (target === `/${mod ?? ""}` || (target === "/advanced" && ADVANCED.has(mod ?? "")) || (target === "/scan" && CHECK.has(mod ?? ""))) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    // A cluster in the URL wins over the selector, so deep links are unambiguous.
    if (isCluster(a) && available.includes(a) && a !== ctx.cluster) {
      ctx.cluster = a;
      clusterSelect.value = a;
      store("qshift.cluster", a);
    }
    const cluster = isCluster(a) && available.includes(a) ? a : null;
    const address = b && looksLikeAddress(b) ? b : null;
    let view: HTMLElement;
    let title = "QSHIFT";
    switch (mod) {
      case undefined:
        view = homeView(ctx);
        break;
      case "scan":
        view = cluster && address ? reportView(ctx, cluster, address) : scanLanding(ctx);
        title = cluster && address ? `Report ${address.slice(0, 6)}… — QSHIFT` : "Scan — QSHIFT";
        break;
      case "wallet":
        view = cluster && address ? reportView(ctx, cluster, address, "wallet") : walletLanding(ctx);
        title = "Wallet (watch-only) — QSHIFT";
        break;
      case "migrate":
        view = migrateView(ctx, cluster, address);
        title = "Migrate — QSHIFT";
        break;
      case "verify":
        view = verifyView(ctx, a && /^[0-9a-f]{64}$/.test(a) ? a : null);
        title = "Verify — QSHIFT";
        break;
      case "pulse":
        view = pulseView(ctx);
        title = "Pulse — QSHIFT";
        break;
      case "launch":
        view = launchView(ctx);
        title = "Launch check — QSHIFT";
        break;
      case "developers":
        view = developersView(ctx);
        title = "Developers — QSHIFT";
        break;
      case "learn":
        view = learnView(ctx);
        title = "Learn — QSHIFT";
        break;
      case "advanced":
        view = advancedView(ctx);
        title = "Tools — QSHIFT";
        break;
      case "compare":
        // /compare/<cluster>/<a,b,c>: the list is validated address by address inside the view.
        view = compareView(ctx, cluster, cluster && b && b.split(",").every(looksLikeAddress) ? b : null);
        title = "Compare tokens — QSHIFT";
        break;
      case "blast":
        view = blastView(ctx, cluster, address);
        title = "Blast radius — QSHIFT";
        break;
      case "lab":
        view = labView(ctx, cluster, address);
        title = "Lab — QSHIFT";
        break;
      case "watch":
        view = watchView(ctx);
        title = "Watch — QSHIFT";
        break;
      case "data-source":
        view = dataSourceView(ctx);
        title = "Data source — QSHIFT";
        break;
      default:
        view = h("div", { class: "page" }, h("h1", { style: "font-size:26px" }, "Page not found"), h("p", { class: "muted", style: "margin-top:10px" }, "That address does not exist on this site. ", h("a", { href: "/", "data-link": true }, "Go to the start page.")));
    }
    document.title = title;
    clear(main);
    main.append(view);
    window.scrollTo(0, 0);
  }

  // Same-origin links marked data-link are handled without a page load.
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || (e as MouseEvent).button !== 0 || (e as MouseEvent).metaKey || (e as MouseEvent).ctrlKey || (e as MouseEvent).shiftKey) return;
    const link = (e.target as Element | null)?.closest?.("a[data-link]");
    if (!link) return;
    const href = link.getAttribute("href");
    if (!href || !href.startsWith("/")) return;
    e.preventDefault();
    ctx.go(href);
    main.focus({ preventScroll: true });
  });
  window.addEventListener(site.staticMode ? "hashchange" : "popstate", render);
  const foot = document.querySelector(".foot");
  foot?.prepend(h("p", {}, h("a", { href: REPO_URL, rel: "noopener noreferrer", target: "_blank" }, "Source on GitHub"), " · ", h("a", { href: "/learn", "data-link": true }, "Learn"), " · ", h("a", { href: "/data-source", "data-link": true }, "Data source"), " · Apache-2.0"));
  render();
}

void start();
