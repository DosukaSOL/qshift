/**
 * Builds the static website (GitHub Pages) into dist/site.
 *
 * The site has no server. The interface and the open-source engine are shipped as
 * plain ES modules (TypeScript with the types stripped — no bundler, no minifier, so
 * what runs in the browser can be read against the source), and RPC reads are made
 * by the visitor's browser.
 *
 *   node scripts/build-site.ts [--base-url https://owner.github.io/qshift/]
 */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist", "site");
const baseArg = process.argv.indexOf("--base-url");
const baseUrl = baseArg > 0 ? process.argv[baseArg + 1]! : "";
if (baseUrl && !/^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9._/-]*$/.test(baseUrl)) throw new Error("--base-url must be an https URL ending in /");

/** Package name -> [source dir, output dir under m/]. Only these may be imported by browser code. */
const PACKAGES: Record<string, [string, string]> = {
  "@qshift/schemas": ["packages/schemas/src", "schemas"],
  "@qshift/rules": ["packages/rules/src", "rules"],
  "@qshift/core": ["packages/core/src", "core"],
  "@qshift/protocol-adapters": ["packages/protocol-adapters/src", "protocol-adapters"],
  "@qshift/solana-adapters": ["packages/solana-adapters/src", "solana-adapters"],
  "@qshift/tx-planner": ["packages/tx-planner/src", "tx-planner"],
};
const WEB: [string, string] = ["apps/web/src", "web"];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

let modules = 0;
for (const [src, name] of [...Object.values(PACKAGES), WEB]) {
  const dir = join(root, src);
  for (const file of walk(dir)) {
    if (!file.endsWith(".ts")) continue;
    const rel = relative(dir, file).split("\\").join("/");
    const target = join(out, "m", name, rel.replace(/\.ts$/, ".js"));
    const fromDir = posix.dirname(posix.join("m", name, rel));
    let js = stripTypeScriptTypes(readFileSync(file, "utf8"), { mode: "strip" });
    js = js.replace(/(from\s+|import\s*\(\s*|import\s+)(["'])([^"']+)\2/g, (_whole, lead: string, quote: string, spec: string) => {
      let resolved: string;
      if (spec.startsWith("@qshift/")) {
        const pkg = PACKAGES[spec];
        if (!pkg) throw new Error(`${src}/${rel}: browser code may not import ${spec}`);
        resolved = posix.relative(fromDir, posix.join("m", pkg[1], "index.js"));
        if (!resolved.startsWith(".")) resolved = "./" + resolved;
      } else if (spec.startsWith("./") || spec.startsWith("../")) {
        if (!spec.endsWith(".ts")) throw new Error(`${src}/${rel}: relative import without .ts extension: ${spec}`);
        resolved = spec.replace(/\.ts$/, ".js");
      } else {
        throw new Error(`${src}/${rel}: unsupported import "${spec}" (the site ships no third-party code)`);
      }
      return `${lead}${quote}${resolved}${quote}`;
    });
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, js);
    modules++;
  }
}

const publicDir = join(root, "apps", "web", "public");
cpSync(publicDir, out, { recursive: true });

// The connect-src is https: because the visitor may choose their own RPC provider.
// There is no inline or third-party script, and the page holds no secret to exfiltrate.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src https:; font-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'";
let html = readFileSync(join(publicDir, "index.html"), "utf8");
const social = baseUrl
  ? `\n  <link rel="canonical" href="${baseUrl}">\n  <meta property="og:type" content="website">\n  <meta property="og:url" content="${baseUrl}">\n  <meta property="og:title" content="QSHIFT — evidence for Solana's post-quantum transition">\n  <meta property="og:description" content="Paste a Solana address. See who can sign for it, how each role is authorized, and what the post-quantum transition changes. Read-only, runs in your browser.">\n  <meta property="og:image" content="${baseUrl}social-preview.png">\n  <meta name="twitter:card" content="summary_large_image">`
  : "";
html = html
  .replace('<html lang="en">', '<html lang="en" data-mode="static">')
  .replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${CSP}">${social}`)
  .replace('href="/favicon.svg"', 'href="./favicon.svg"')
  .replace('href="/apple-touch-icon.png"', 'href="./apple-touch-icon.png"')
  .replace('href="/app.css"', 'href="./app.css"')
  .replace('src="/theme.js"', 'src="./theme.js"')
  .replace('src="/m/web/main.ts"', 'src="./m/web/main.js"')
  .replace('<a class="skip" href="#main">Skip to content</a>', '<a class="skip" href="#main" id="skip">Skip to content</a>');
if (/(?:href|src)="\/[^/]/.test(html)) throw new Error("index.html still has a root-absolute URL");
writeFileSync(join(out, "index.html"), html);
writeFileSync(join(out, "404.html"), html);
writeFileSync(join(out, ".nojekyll"), "");
writeFileSync(join(out, "robots.txt"), "User-agent: *\nAllow: /\n");

console.log(`built ${modules} modules into ${relative(root, out)}`);
