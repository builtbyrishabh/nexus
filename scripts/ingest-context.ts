import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { batchContextPrompt, parseBatchContexts } from "~/server/ingest/contextualize";
import type { ContextDocument } from "~/server/ingest/contextualize";

const exec = promisify(execFile);
export type ContextRunner = "codex" | "claude";

export class ContextUsageLimitError extends Error {}

async function runContextPrompt(runner: ContextRunner, prompt: string): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), "nexus-ingest-"));
  const output = join(cwd, "context.json");
  const args = runner === "codex"
    ? [
        "exec", "--model", "gpt-6.1-terra", "-c", 'model_reasoning_effort="medium"',
        "--ignore-user-config", "--ephemeral", "--sandbox", "read-only", "--skip-git-repo-check",
        "--json", "--output-last-message", output, "-",
      ]
    : [
        "-p", "--model", "claude-haiku-5-5", "--tools", "", "--strict-mcp-config",
        "--safe-mode", "--no-session-persistence",
      ];
  try {
    // Use the local subscription credentials. Keep API keys and database access in the parent.
    const result = exec(runner, args, {
      cwd,
      env: {
        HOME: homedir(),
        NODE_ENV: process.env.NODE_ENV,
        PATH: process.env.PATH,
        CODEX_HOME: process.env.CODEX_HOME,
        CLAUDE_CONFIG_DIR: join(homedir(), ".claude-alt"),
      },
      timeout: 15 * 60_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    result.child.stdin?.on("error", () => undefined);
    result.child.stdin?.end(prompt);
    const { stdout } = await result;
    return runner === "codex" ? await readFile(output, "utf8") : stdout;
  } catch (error) {
    const diagnostics = error instanceof Error
      ? [error.message, "stdout" in error ? error.stdout : "", "stderr" in error ? error.stderr : ""].join("\n")
      : "";
    if (/usage.limit|rate.limit|hit your limit|limit reached|out of credits|resets? at/i.test(diagnostics)) {
      throw new ContextUsageLimitError(`${runner} context runner reached its subscription limit`);
    }
    if (/context.length.exceeded|context window|payload too large|string_above_max_length|input is too long/i.test(diagnostics)) {
      throw new Error(`${runner} rejected a context prompt of ${prompt.length} characters as too large`);
    }
    const code = error instanceof Error && "code" in error ? ` (${error.code})` : "";
    throw new Error(`${runner} context runner failed${code}`);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

// Batch the transcript once per video when using the local subscription CLIs.
export function localContextualizer(runner: ContextRunner) {
  return async (doc: ContextDocument, chunks: string[]): Promise<string[]> => {
    const prompt = batchContextPrompt(doc, chunks);
    for (let attempt = 0; ; attempt++) {
      const output = await runContextPrompt(runner, attempt === 0
        ? prompt
        : `${prompt}\nThe previous response did not match the required JSON format. Check that the array has exactly ${chunks.length} strings.`);
      try {
        return parseBatchContexts(output, chunks.length);
      } catch {
        if (attempt > 0) {
          throw new Error(`${runner} returned invalid JSON for ${chunks.length} context blurbs twice`);
        }
      }
    }
  };
}
