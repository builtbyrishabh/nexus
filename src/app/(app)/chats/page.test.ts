// @vitest-environment happy-dom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpLink } from "@trpc/client";
import type { UIMessage } from "ai";
import { useQueryState } from "nuqs";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import SuperJSON from "superjson";
import { expect, it, vi } from "vitest";

import ChatsPage from "~/app/(app)/chats/page";
import { TooltipProvider } from "~/components/ui/tooltip";
import { api } from "~/trpc/react";

vi.mock("~/server/api/root", () => ({}));
vi.mock("~/app/_components/prompt-box", () => ({
  PromptBox: ({ onSubmit }: { onSubmit: (text: string) => void }) =>
    createElement("button", { onClick: () => onSubmit("First question") }, "Send"),
}));

it("discards in-flight history on return, never resends the seed, and falls back to cached history", async () => {
  const queryClient = new QueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  let newThreadId: string | null = null;
  let reopenHistoryRequested = false;
  let oldHistory: (() => void) | undefined;
  let oldHistorySignal: AbortSignal | null | undefined;
  let reopenHistory: ((messages: UIMessage[]) => void) | undefined;
  let historyUnavailable = false;
  const trpcClient = api.createClient({
    links: [httpLink({
      url: "http://localhost/api/trpc",
      transformer: SuperJSON,
      fetch: async (input, init) => {
        const url = new URL(String(input));
        const response = (messages: UIMessage[]) =>
          Response.json({ result: { data: SuperJSON.serialize(messages) } });
        if (
          !url.pathname.endsWith("/chats.messages") ||
          url.searchParams.get("input") === SuperJSON.stringify({ threadId: "other" })
        ) {
          return response([]);
        }
        if (historyUnavailable) throw new Error("History unavailable");
        if (!reopenHistoryRequested) {
          oldHistorySignal = init?.signal;
          return new Promise((resolve) => { oldHistory = () => resolve(response([])); });
        }
        return new Promise((resolve) => { reopenHistory = (messages) => resolve(response(messages)); });
      },
    })],
  });
  let finishPost: ((response: Response) => void) | undefined;
  const post = vi.fn(() => new Promise<Response>((resolve) => {
    finishPost = resolve;
  }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", post);

  function ThreadLinks() {
    const [, setThreadId] = useQueryState("id");
    return createElement("div", null,
      createElement("button", { onClick: () => void setThreadId("other") }, "Other chat"),
      createElement("button", { onClick: () => void setThreadId(newThreadId) }, "Reopen chat"),
    );
  }

  async function click(label: string) {
    const button = [...container.querySelectorAll("button")].find((button) => button.textContent === label);
    if (!button) throw new Error(`Button missing: ${label}`);
    await act(async () => { button.click(); });
  }

  try {
    await act(async () => root.render(createElement(StrictMode, null,
      createElement(QueryClientProvider, { client: queryClient },
        createElement(api.Provider, {
          client: trpcClient,
          queryClient,
          children: createElement(NuqsTestingAdapter, {
            hasMemory: true,
            onUrlUpdate: ({ searchParams }) => { newThreadId ??= searchParams.get("id"); },
            children: createElement(TooltipProvider, null,
              createElement(ThreadLinks),
              createElement(ChatsPage),
            ),
          }),
        }),
      ),
    )));

    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(container.textContent).toContain("Your library is empty");
    });
    await click("Send");
    expect(post).toHaveBeenCalledTimes(1);
    expect(oldHistory).toBeDefined();

    await click("Other chat");
    reopenHistoryRequested = true;
    await click("Reopen chat");
    expect(container.textContent).not.toContain("Send");
    expect(reopenHistory).toBeDefined();
    expect(oldHistorySignal?.aborted).toBe(true);

    await act(async () => oldHistory?.());
    expect(container.textContent).not.toContain("Send");

    await act(async () => reopenHistory?.([{
      id: "saved-message",
      role: "user",
      parts: [{ type: "text", text: "First question" }],
    }]));
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(container.textContent).toContain("First question");
    });
    expect(container.textContent?.match(/Thinking…/g)).toHaveLength(1);
    expect(post).toHaveBeenCalledTimes(1);

    await click("Other chat");
    historyUnavailable = true;
    await click("Reopen chat");
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(container.textContent).toContain("First question");
    });
    expect(post).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => {
      root.unmount();
      oldHistory?.();
      reopenHistory?.([]);
      finishPost?.(new Response("Provider failed", { status: 500 }));
    });
    queryClient.clear();
    vi.unstubAllGlobals();
  }
});
