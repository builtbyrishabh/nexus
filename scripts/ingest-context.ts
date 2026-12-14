import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import type { ContextGenerator } from "~/server/ingest/contextualize";

const exec = promisify(execFile);

/** The model each subscription CLI uses unless the operator passes `--context-model`. */
export const DEFAULT_CONTEXT_MODELS = { codex: "gpt-6.1-terra", claude: "claude-sonnet-5-5" };
export type ContextRunner = keyof typeof DEFAULT_CONTEXT_MODELS;

export class ContextUsageLimitError extends Error {}

/** Runs one context prompt through a tool-less subscription CLI and returns its answer. */
async function runContextPrompt(runner: ContextRunner, model: string, prompt: string): Promise<string> {
  const scratch = await mkdtemp(join(tmpdir(), "nexus-ingest-"));
  const codexHome = join(scratch, "codex-home");
  const cwd = runner === "codex" ? join(scratch, "workspace") : scratch;
  const output = join(cwd, "context.txt");
  // Prompts contain untrusted transcript text. Disable tools and give Codex a read allowlist.
  const args = runner === "codex"
    ? [
        "exec", "--model", model, "-c", 'model_reasoning_effort="medium"',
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
        "-p", "--model", model, "--tools", "", "--strict-mcp-config",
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
    // Use the local subscription login (USER names Claude's macOS Keychain entry). Keep API keys
    // and database access in the parent.
    const result = exec(runner, args, {
      cwd,
      env: {
        HOME: homedir(),
        USER: process.env.USER,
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

/**
 * Blurbs from a local subscription CLI instead of the Gateway: same per-chunk prompt, four calls
 * in flight. Each call is a separate CLI process; the CLI itself retries transient errors.
 */
export function localContextGenerator(
  runner: ContextRunner,
  model = DEFAULT_CONTEXT_MODELS[runner],
): ContextGenerator {
  return { generate: (prompt) => runContextPrompt(runner, model, prompt), concurrency: 4 };
}
