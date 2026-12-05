/**
 * Minimal secret scan over files git would commit. Fails (exit 1) on anything that
 * looks like a credential or private key. It is a tripwire, not a guarantee; CI
 * should also run a dedicated scanner.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";

const PATTERNS: [string, RegExp][] = [
  ["private key block", /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ["Solana keypair array (64 bytes)", /\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ["GitHub fine-grained token", /\bgithub_pat_[A-Za-z0-9_]{40,}\b/],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ["API key in URL", /[?&](?:api[-_]?key|apikey|token|access_token)=(?!SECRET123\b|SUPERSECRET\b|TOPSECRET\b|k\b)[A-Za-z0-9_\-]{16,}/i],
  ["bearer token", /\bBearer\s+[A-Za-z0-9_\-.]{24,}\b/],
  ["generic secret assignment", /\b(?:secret|password|passwd|private[_-]?key)\s*[:=]\s*["'][^"'\s]{12,}["']/i],
  ["email address", /\b[A-Za-z0-9._%+-]+@(?!users\.noreply\.github\.com|anthropic\.com|example\.(?:com|invalid))[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/],
];

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" }).split("\n").filter(Boolean);
const findings: string[] = [];
for (const file of files) {
  if (/\.(png|ico|jpg|jpeg|gif|woff2?)$/i.test(file)) continue;
  if (/(^|\/)\.env(\.|$)/.test(file) && !file.endsWith(".env.example")) findings.push(`${file}: environment file must not be committed`);
  let size = 0;
  try {
    size = statSync(file).size;
  } catch {
    continue;
  }
  if (size > 2 * 1024 * 1024) continue;
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, i) => {
    if (file === "scripts/secret-scan.ts") return;
    for (const [name, re] of PATTERNS) if (re.test(line)) findings.push(`${file}:${i + 1}: ${name}`);
  });
}
if (findings.length) {
  console.error(`secret scan: ${findings.length} finding(s)\n` + findings.join("\n"));
  process.exit(1);
}
console.log(`secret scan: ${files.length} files checked, nothing found`);
