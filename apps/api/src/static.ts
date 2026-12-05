/**
 * Static asset table for the web app. Built once at startup from a fixed set of
 * directories; request paths are looked up in a Map, never joined onto the file
 * system, so there is no path traversal surface.
 *
 * TypeScript sources (the web app and the open-source core, which runs in the
 * browser for local verification) are type-stripped with Node's built-in
 * `stripTypeScriptTypes` and their workspace imports rewritten to served paths.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { extname, join } from "node:path";

export interface Asset {
  type: string;
  body: Buffer;
  immutable: boolean;
}

export interface StaticAssets {
  resolve(pathname: string): Asset | null;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
};

/** Workspace packages the browser is allowed to load, and where they are served. */
const BROWSER_PACKAGES: Record<string, string> = {
  "@qshift/schemas": "/m/schemas/index.ts",
  "@qshift/rules": "/m/rules/index.ts",
  "@qshift/core": "/m/core/index.ts",
  "@qshift/protocol-adapters": "/m/protocol-adapters/index.ts",
  "@qshift/solana-adapters": "/m/solana-adapters/index.ts",
  "@qshift/tx-planner": "/m/tx-planner/index.ts",
};

/** Client-side routes that all serve the app shell. */
const APP_ROUTES = /^\/(scan|migrate|verify|pulse|developers|launch|wallet|learn|data-source|advanced|compare|blast|lab|watch)(\/[A-Za-z0-9._~,-]{1,240}){0,3}\/?$/;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function toModule(source: string): Buffer {
  let js = stripTypeScriptTypes(source, { mode: "strip" });
  js = js.replace(/(from\s+|import\s*\(\s*|import\s+)(["'])(@qshift\/[a-z-]+)\2/g, (whole, lead: string, quote: string, spec: string) => {
    const target = BROWSER_PACKAGES[spec];
    if (!target) throw new Error(`browser code may not import ${spec}`);
    return `${lead}${quote}${target}${quote}`;
  });
  return Buffer.from(js, "utf8");
}

export function loadStaticAssets(repoRoot: string): StaticAssets {
  const table = new Map<string, Asset>();
  const publicDir = join(repoRoot, "apps", "web", "public");
  for (const file of walk(publicDir)) {
    const rel = "/" + file.slice(publicDir.length + 1).split("\\").join("/");
    const type = TYPES[extname(file)];
    if (!type) continue;
    table.set(rel, { type, body: readFileSync(file), immutable: false });
  }
  const modules: [string, string][] = [
    ["/m/web/", join(repoRoot, "apps", "web", "src")],
    ["/m/core/", join(repoRoot, "packages", "core", "src")],
    ["/m/schemas/", join(repoRoot, "packages", "schemas", "src")],
    ["/m/rules/", join(repoRoot, "packages", "rules", "src")],
    ["/m/protocol-adapters/", join(repoRoot, "packages", "protocol-adapters", "src")],
    ["/m/solana-adapters/", join(repoRoot, "packages", "solana-adapters", "src")],
    ["/m/tx-planner/", join(repoRoot, "packages", "tx-planner", "src")],
  ];
  for (const [prefix, dir] of modules) {
    for (const file of walk(dir)) {
      if (extname(file) !== ".ts") continue;
      const rel = prefix + file.slice(dir.length + 1).split("\\").join("/");
      table.set(rel, { type: "text/javascript; charset=utf-8", body: toModule(readFileSync(file, "utf8")), immutable: false });
    }
  }
  const shell = table.get("/index.html") ?? null;
  return {
    resolve(pathname: string): Asset | null {
      if (pathname === "/" || APP_ROUTES.test(pathname)) return shell;
      return table.get(pathname) ?? null;
    },
  };
}
