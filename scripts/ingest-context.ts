import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { batchContextPrompt, parseBatchContexts } from "~/server/ingest/contextualize";
import type { ContextDocument } from "~/server/ingest/contextualize";

const exec = promisify(execFile);
const CONTEXT_BATCH_SIZE = 125;
export type ContextRunner = "codex" | "claude";

export class ContextUsageLimitError extends Error {}

async function runContextPrompt(runner: ContextRunner, prompt: string): Promise<string> {
  const scratch = await mkdtemp(join(tmpdir(), "nexus-ingest-"));
  const codexHome = join(scratch, "codex-home");
  const cwd = runner === "codex" ? join(scratch, "workspace") : scratch;
  const output = join(cwd, "context.json");
  // Prompts contain untrusted transcript text. Disable tools and give Codex a read allowlist.
  const args = runner === "codex"
    ? [
        "exec", "--model", "gpt-6.1-terra", "-c", 'model_reasoning_effort="medium"',
        "--ignore-user-config", "--ignore-rules", "--ephemeral", "--skip-git-repo-check",
        "--disable", "shell_tool", "--disable", "shell_snapshot", "--disable", "view_image",
        "--disable", "apps", "--disable", "plugins", "--disable", "hooks",
        "--disable", "multi_agent_v2", "-c", "agents.enabled=false",
        "-c", 'web_search="disabled"', "-c", 'approval_policy="never"',
        "-c", "project_doc_max_bytes=0", "-c", 'default_permissions="ingest"',
        "-c", 'permissions.ingest.filesystem={":minimal"="read",":workspace_roots"="read"}',
        "-c", "permissions.ingest.network.enabled=false",
        "--json", "--output-last-message", output, "-",
      ]
    : [
        "-p", "--model", "claude-haiku-5-5", "--tools", "", "--strict-mcp-config",
        "--restricted", "--safe-mode", "--no-session-persistence",
      ];
  try {
    if (runner === "codex") {
      // Codex loads global AGENTS.md even with --ignore-user-config, so give it an empty home.
      // Link the caller's login: Codex writes refreshed tokens through the link to the real file.
      const callerCodexHome = process.env.CODEX_HOME || join(homedir(), ".codex");
      await mkdir(codexHome, { mode: 0o700 });
      await symlink(join(callerCodexHome, "auth.json"), join(codexHome, "auth.json"));
      await mkdir(cwd);
    }
    // Use the local subscription credentials. Keep API keys and database access in the parent.
    const result = exec(runner, args, {
      cwd,
      env: {
        HOME: homedir(),
        NODE_ENV: process.env.NODE_ENV,
        PATH: process.env.PATH,
        ...(runner === "codex"
          ? { CODEX_HOME: codexHome }
          : { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR }),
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
    await rm(scratch, { recursive: true, force: true });
  }
}

// Keep subscription CLI responses small while giving each batch the full transcript.
export function localContextualizer(runner: ContextRunner, runPrompt = runContextPrompt) {
  return async (doc: ContextDocument, chunks: string[]): Promise<string[]> => {
    const contexts: string[] = [];
    for (let start = 0; start < chunks.length; start += CONTEXT_BATCH_SIZE) {
      const batch = chunks.slice(start, start + CONTEXT_BATCH_SIZE);
      const prompt = batchContextPrompt(doc, batch);
      for (let attempt = 0; ; attempt++) {
        const output = await runPrompt(runner, attempt === 0
          ? prompt
          : `${prompt}\nThe previous response did not match the required JSON format. Check that every number from 1 to ${batch.length} appears exactly once and has a nonblank blurb.`);
        try {
          contexts.push(...parseBatchContexts(output, batch.length));
          break;
        } catch {
          if (attempt > 0) {
            throw new Error(`${runner} returned invalid JSON for ${batch.length} context blurbs twice`);
          }
        }
      }
    }
    return contexts;
  };
}
