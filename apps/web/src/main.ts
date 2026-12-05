/**
 * App shell and client-side router. One origin, no third-party scripts, no wallet
 * adapter, no analytics. The only thing stored in the browser is the theme and the
 * last selected cluster.
 */
import { CLUSTERS, type ClusterId } from "@qshift/schemas";
import { api, clear, currentPath, errorBox, h, looksLikeAddress, mark, site } from "./dom.ts";
import { REPO_URL, dataSourceView, learnView } from "./info.ts";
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

const MODULES: [string, string][] = [["/scan", "Scan"], ["/migrate", "Migrate"], ["/verify", "Verify"], ["/pulse", "Pulse"], ["/launch", "Launch"], ["/wallet", "Wallet"], ["/learn", "Learn"], ["/developers", "Developers"]];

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

  const clusterSelect = h("select", { "aria-label": "Cluster" }, available.map((c) => h("option", { value: c }, c === "localnet" ? "localnet (synthetic fixtures)" : c)));
  clusterSelect.value = ctx.cluster;
  clusterSelect.addEventListener("change", () => {
    if (isCluster(clusterSelect.value)) {
      ctx.cluster = clusterSelect.value;
      store("qshift.cluster", ctx.cluster);
      render();
    }
  });
  const themeButton = h("button", { type: "button", class: "quiet", "aria-label": "Switch between light and dark theme" }, "Theme");
  themeButton.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = current === "dark" ? "light" : "dark";
    applyTheme(next);
    store("qshift.theme", next);
  });
  const nav = h("nav", { class: "modules", "aria-label": "Modules" }, MODULES.map(([href, name]) => h("a", { href, "data-link": true }, name)));
  top.append(h("div", { class: "top-row" }, h("a", { class: "brand", href: "/", "data-link": true, "aria-label": "QSHIFT home" }, mark(), "QSHIFT"), nav, h("div", { class: "top-tools" }, clusterSelect, themeButton)));

  function render(): void {
    const seg = currentPath().split("/").filter(Boolean);
    const [mod, a, b] = seg;
    for (const link of nav.querySelectorAll("a")) {
      if (link.getAttribute("href") === `/${mod ?? ""}`) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    // A cluster in the URL wins over the selector, so deep links are unambiguous.
    if (isCluster(a) && available.includes(a) && a !== ctx.cluster) {
      ctx.cluster = a;
      clusterSelect.value = a;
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
