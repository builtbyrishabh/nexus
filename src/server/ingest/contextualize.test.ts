import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { batchContextPrompt, contextPrompt, parseBatchContexts } from "~/server/ingest/contextualize";

import { localContextualizer } from "../../../scripts/ingest-context";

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

describe("batched contexts", () => {
  it("reorders numbered responses and retries only the batch with a duplicate number", async () => {
    const doc = { title: "The Sales Funnel", text: "Full transcript goes here." };
    const chunks = Array.from({ length: 127 }, (_, index) => `Chunk ${index + 1}`);
    const blurbs = chunks.map((chunk) => `Blurb for ${chunk}`);
    const firstBatch = blurbs.slice(0, 125).map((blurb, index) => ({ n: index + 1, blurb }));
    const lastBatch = blurbs.slice(125).map((blurb, index) => ({ n: index + 1, blurb }));
    const runPrompt = vi.fn()
      .mockResolvedValueOnce(JSON.stringify(firstBatch.reverse()))
      .mockResolvedValueOnce(JSON.stringify(lastBatch.map((entry) => ({ ...entry, n: 1 }))))
      .mockResolvedValueOnce(JSON.stringify(lastBatch.reverse()));

    await expect(localContextualizer("codex", runPrompt)(doc, chunks)).resolves.toEqual(blurbs);
    const finalPrompt = batchContextPrompt(doc, chunks.slice(125));
    expect(runPrompt).toHaveBeenCalledTimes(3);
    expect(runPrompt).toHaveBeenNthCalledWith(1, "codex", batchContextPrompt(doc, chunks.slice(0, 125)));
    expect(runPrompt).toHaveBeenNthCalledWith(2, "codex", finalPrompt);
    expect(runPrompt).toHaveBeenNthCalledWith(3, "codex", expect.stringContaining(`${finalPrompt}\nThe previous response`));
  });

  it("keeps the caller's Codex login when the runner refreshes it in its scratch home", async () => {
    const root = await mkdtemp(join(tmpdir(), "nexus-codex-auth-"));
    const bin = join(root, "bin");
    const callerHome = join(root, "codex");
    await mkdir(bin);
    await mkdir(callerHome);
    await writeFile(join(callerHome, "auth.json"), '{"tokens":"old"}');
    // Fake Codex: refresh the login it was given, then answer the batch.
    await writeFile(join(bin, "codex"), `#!/usr/bin/env node
const { writeFileSync } = require("node:fs");
const args = process.argv;
writeFileSync(process.env.CODEX_HOME + "/auth.json", '{"tokens":"refreshed"}');
writeFileSync(args[args.indexOf("--output-last-message") + 1], '[{"n":1,"blurb":"Context."}]');
`, { mode: 0o755 });
    vi.stubEnv("CODEX_HOME", callerHome);
    vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
    try {
      await expect(localContextualizer("codex")({ title: "Title", text: "Transcript." }, ["Chunk"]))
        .resolves.toEqual(["Context."]);
      await expect(readFile(join(callerHome, "auth.json"), "utf8")).resolves.toBe('{"tokens":"refreshed"}');
    } finally {
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("asks for one blurb per numbered chunk using the title and full transcript", () => {
    const prompt = batchContextPrompt(
      { title: "The Sales Funnel", text: "Full transcript goes here." },
      ["First chunk", "Second chunk"],
    );
    expect(prompt).toContain("<document>\nTitle: The Sales Funnel\n\nFull transcript goes here.\n</document>");
    expect(prompt).toContain('<chunk number="1">\nFirst chunk\n</chunk>');
    expect(prompt).toContain('<chunk number="2">\nSecond chunk\n</chunk>');
    expect(prompt).toContain('{"n":1,"blurb":"Context for chunk 1."}');
    expect(prompt).toContain("each chunk number from 1 to 2 exactly once");
    expect(prompt).toContain("Name the specific topic, person, or idea");
  });

  it("trims blurbs and rejects invalid JSON or incomplete chunk coverage", () => {
    expect(parseBatchContexts('[{"n":2,"blurb":"Second."},{"n":1,"blurb":" First. "}]', 2))
      .toEqual(["First.", "Second."]);
    for (const invalid of [
      "broken JSON",
      '[{"n":1,"blurb":"First."}]',
      '[{"n":1,"blurb":"First."},{"n":2,"blurb":" "}]',
      '[{"n":1,"blurb":"First."},{"n":3,"blurb":"Second."}]',
    ]) {
      expect(() => parseBatchContexts(invalid, 2)).toThrow();
    }
  });

  it("gives repeated chunks distinct numbers without changing a large transcript", () => {
    const filler = "a".repeat(850_000);
    const transcript = `Repeated passage.\n${filler}\nRepeated passage.`;
    const prompt = batchContextPrompt(
      { title: "The Sales Funnel", text: transcript },
      ["Repeated passage.", "Repeated passage."],
    );
    expect(prompt).toContain(`${transcript}\n</document>`);
    expect(prompt).toContain('<chunk number="1">\nRepeated passage.\n</chunk>');
    expect(prompt).toContain('<chunk number="2">\nRepeated passage.\n</chunk>');
  });
});
