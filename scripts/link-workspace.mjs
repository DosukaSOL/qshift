// Zero-install workspace linking: creates node_modules/@qshift/* symlinks so the
// repo runs with nothing but Node >= 22.18. `pnpm install` does the same thing.
import { mkdirSync, readdirSync, symlinkSync, rmSync, existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const scope = join(root, "node_modules", "@qshift");
mkdirSync(scope, { recursive: true });
for (const name of readdirSync(join(root, "packages"))) {
  const target = join(root, "packages", name);
  if (!existsSync(join(target, "package.json"))) continue;
  const link = join(scope, name);
  rmSync(link, { recursive: true, force: true });
  symlinkSync(relative(scope, target), link, "dir");
  console.log(`linked @qshift/${name}`);
}
