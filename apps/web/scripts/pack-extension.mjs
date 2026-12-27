// Zips apps/extension into public/downloads/acezilla-scanner.zip before every build, so the Scanner page always
// offers the extension that matches the deployed app. The zip holds one folder, acezilla-scanner/, ready for
// Chrome › Extensions › Load unpacked.
import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "../../extension");
const outDir = join(here, "../public/downloads");
const files = {};
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    if (name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files[`acezilla-scanner/${relative(src, p).split("\\").join("/")}`] = [new Uint8Array(readFileSync(p)), { mtime: new Date("2026-01-01") }];
  }
};
walk(src);
const { version } = JSON.parse(readFileSync(join(src, "manifest.json"), "utf8"));
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "acezilla-scanner.zip"), zipSync(files, { level: 9 }));
console.log(`[pack-extension] acezilla-scanner.zip v${version}, ${Object.keys(files).length} files`);
