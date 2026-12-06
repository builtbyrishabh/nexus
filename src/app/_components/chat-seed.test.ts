import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
});

describe("pending chat prompts", () => {
  it("keeps the prompt for the selected thread through an in-page retry", async () => {
    const { queueChatSeed, takeChatSeed } = await import("./chat-seed");
    queueChatSeed("new-thread", "What should I practice?");

    expect(takeChatSeed("saved-thread")).toBeNull();
    expect(takeChatSeed("new-thread")).toBe("What should I practice?");
    expect(takeChatSeed("new-thread")).toBeNull();
  });

  it("restores the prompt after a reload and consumes it only once across remounts", async () => {
    const values = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, text: string) => values.set(key, text),
      removeItem: (key: string) => values.delete(key),
    });
    const before = await import("./chat-seed");
    before.queueChatSeed("new-thread", "What should I practice?");
    expect(before.saveChatSeedForReload("new-thread")).toBe(true);

    vi.resetModules();
    const after = await import("./chat-seed");
    expect(after.takeChatSeed("new-thread")).toBe("What should I practice?");

    vi.resetModules();
    const remounted = await import("./chat-seed");
    expect(remounted.takeChatSeed("new-thread")).toBeNull();
  });
});
