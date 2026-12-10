import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { contextPrompt, contextualizeChunks } from "~/server/ingest/contextualize";

import { ContextUsageLimitError, localContextGenerator } from "../../../scripts/ingest-context";

const doc = { title: "The Sales Funnel", text: "Full transcript goes here." };

describe("contextPrompt", () => {
  it("puts the title inside the document so title-only framing reaches the blurb", () => {
    const prompt = contextPrompt(
      { title: "My Actual Social Media Strategy For 2027", text: "the five steps of the algorithm" },
      "step one is question the requirements",
    );
    const doc = prompt.slice(prompt.indexOf("<document>"), prompt.indexOf("</document>"));
    expect(doc).toContain("Title: My Actual Social Media Strategy For 2027");
    expect(doc).toContain("the five steps of the algorithm");
    expect(prompt.indexOf("<document>")).toBe(0); // document first: shared prefix per video
    expect(prompt).toContain("step one is question the requirements");
  });
});

describe("contextualizeChunks", () => {
  it("sends each chunk's contextPrompt to the generator and keeps chunk order", async () => {
    const generate = vi.fn(async (prompt: string) => {
      const chunk = prompt.includes("First chunk") ? "first" : "second";
      // The first chunk answers last, so order must come from the input, not completion.
      if (chunk === "first") await new Promise((resolve) => setTimeout(resolve, 5));
      return ` Context for the ${chunk} chunk. \n`;
    });

    await expect(contextualizeChunks(doc, ["First chunk", "Second chunk"], { generate, concurrency: 2 }))
      .resolves.toEqual(["Context for the first chunk.", "Context for the second chunk."]);
    expect(generate.mock.calls.map(([prompt]) => prompt).sort()).toEqual(
      [contextPrompt(doc, "First chunk"), contextPrompt(doc, "Second chunk")].sort(),
    );
  });
});

describe("localContextGenerator", () => {
  let root: string;

  /** Puts a fake CLI named `name` first on PATH. */
  async function fakeCli(name: string, script: string) {
    root = await mkdtemp(join(tmpdir(), "nexus-context-cli-"));
    await mkdir(join(root, "bin"));
    await writeFile(join(root, "bin", name), `#!/usr/bin/env node\n${script}`, { mode: 0o755 });
    vi.stubEnv("PATH", `${join(root, "bin")}:${process.env.PATH}`);
  }

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  it("runs Codex on the chosen model and keeps a login it refreshes in its scratch home", async () => {
    // Fake Codex: refresh the login it was given, then answer with the model it ran on.
    await fakeCli("codex", `const { writeFileSync } = require("node:fs");
const args = process.argv;
writeFileSync(process.env.CODEX_HOME + "/auth.json", '{"tokens":"refreshed"}');
writeFileSync(args[args.indexOf("--output-last-message") + 1], "Context from " + args[args.indexOf("--model") + 1]);
`);
    const callerHome = join(root, "codex");
    await mkdir(callerHome);
    await writeFile(join(callerHome, "auth.json"), '{"tokens":"old"}');
    vi.stubEnv("CODEX_HOME", callerHome);

    await expect(localContextGenerator("codex").generate("prompt")).resolves.toBe("Context from gpt-6.1-terra");
    await expect(readFile(join(callerHome, "auth.json"), "utf8")).resolves.toBe('{"tokens":"refreshed"}');
  });

  it("gives Claude its Keychain user and the chosen model, but no API keys", async () => {
    await fakeCli("claude", `const args = process.argv;
process.stdout.write([process.env.USER, args[args.indexOf("--model") + 1], process.env.AI_GATEWAY_API_KEY].join(" "));
`);
    vi.stubEnv("USER", "operator");
    vi.stubEnv("AI_GATEWAY_API_KEY", "secret");

    await expect(localContextGenerator("claude", "claude-opus-5-5").generate("prompt"))
      .resolves.toBe("operator claude-opus-5-5 ");
  });

  it("lets in-flight CLIs finish and clean up before rethrowing a quota error", async () => {
    // Fake Codex: the "quota" chunk fails at once; the others answer after a delay. Each call
    // logs when it starts and ends.
    await fakeCli("codex", `const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
const chunk = readFileSync(0, "utf8").match(/<chunk>\\n(.*)\\n<\\/chunk>/)[1];
const log = (event) => appendFileSync(__dirname + "/../calls.log", event + " " + chunk + "\\n");
log("start");
if (chunk === "quota") { console.error("You've hit your usage limit"); process.exit(1); }
setTimeout(() => {
  log("end");
  writeFileSync(process.argv[process.argv.indexOf("--output-last-message") + 1], "Context");
}, 300);
`);
    await mkdir(join(root, "tmp"));
    vi.stubEnv("TMPDIR", join(root, "tmp"));

    const run = contextualizeChunks(doc, ["quota", "a", "b", "c", "d"], localContextGenerator("codex"));

    await expect(run).rejects.toBeInstanceOf(ContextUsageLimitError);
    const calls = (await readFile(join(root, "calls.log"), "utf8")).trim().split("\n").sort();
    // Four ran at once; every sibling finished, and "d" never started after the failure.
    expect(calls).toEqual(["end a", "end b", "end c", "start a", "start b", "start c", "start quota"]);
    await expect(readdir(join(root, "tmp"))).resolves.toEqual([]);
  });
});
