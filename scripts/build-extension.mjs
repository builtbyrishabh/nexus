import { copyFile, mkdir } from "node:fs/promises";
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
    define: { "process.env.NEXUS_EXTENSION_ORIGIN": JSON.stringify(origin) },
  }),
  copyFile(new URL("../extension/manifest.json", import.meta.url), new URL("manifest.json", output)),
  copyFile(new URL("../public/nexus-logo.png", import.meta.url), new URL("icon.png", output)),
]);
