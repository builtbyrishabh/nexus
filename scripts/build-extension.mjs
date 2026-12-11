import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const origin = new URL(process.env.NEXUS_EXTENSION_ORIGIN ?? "https://nexus.rishabhjadoun.com").origin;
const output = new URL("../generated/chrome-extension/", import.meta.url);

await mkdir(output, { recursive: true });
await Promise.all([
  build({
    entryPoints: [fileURLToPath(new URL("../extension/background.ts", import.meta.url))],
    outfile: fileURLToPath(new URL("background.js", output)),
    bundle: true,
    format: "esm",
    platform: "browser",
    minify: true,
    legalComments: "inline",
    define: { "process.env.NEXUS_EXTENSION_ORIGIN": JSON.stringify(origin) },
  }),
  readFile(new URL("../extension/manifest.json", import.meta.url), "utf8").then((raw) => {
    const manifest = JSON.parse(raw);
    manifest.externally_connectable = { matches: [`${origin}/*`] };
    return writeFile(new URL("manifest.json", output), JSON.stringify(manifest, null, 2));
  }),
  copyFile(new URL("../public/nexus-logo.png", import.meta.url), new URL("icon.png", output)),
]);
