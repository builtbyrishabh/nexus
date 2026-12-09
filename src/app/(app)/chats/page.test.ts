// @vitest-environment happy-dom

import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { useQueryState } from "nuqs";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import ChatsPage from "~/app/(app)/chats/page";
import { TooltipProvider } from "~/components/ui/tooltip";

const mocks = vi.hoisted(() => ({
  history: vi.fn<(threadId: string) => Promise<UIMessage[]>>(),
  setChats: vi.fn(),
  invalidate: vi.fn(),
}));

vi.mock("~/trpc/react", () => ({
  api: {
    chats: {
      messages: {
        useQuery: ({ threadId }: { threadId: string }, options: { enabled: boolean; staleTime: number }) =>
          useQuery({ ...options, queryKey: [threadId], queryFn: () => mocks.history(threadId) }),
      },
    },
    imports: { sources: { useQuery: () => ({ data: [] }) } },
    useUtils: () => ({
      chats: {
        list: { setData: mocks.setChats, invalidate: mocks.invalidate },
        messages: { invalidate: mocks.invalidate },
      },
    }),
  },
}));

vi.mock("~/app/_components/prompt-box", () => ({
  PromptBox: ({ onSubmit }: { onSubmit: (text: string) => void }) =>
    createElement("button", { onClick: () => onSubmit("First question") }, "Send"),
}));

it("waits for fresh history on return and never sends the seed again", async () => {
  const queryClient = new QueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  let newThreadId: string | null = null;
  let reopenHistoryRequested = false;
  let reopenHistory: ((messages: UIMessage[]) => void) | undefined;
  mocks.history.mockImplementation(async (threadId) => {
    if (threadId !== newThreadId || !reopenHistoryRequested) return [];
    return new Promise((resolve) => { reopenHistory = resolve; });
  });
  const post = vi.fn().mockResolvedValue(new Response("Provider failed", { status: 500 }));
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
        createElement(NuqsTestingAdapter, {
          hasMemory: true,
          onUrlUpdate: ({ searchParams }) => { newThreadId ??= searchParams.get("id"); },
          children: createElement(TooltipProvider, null,
            createElement(ThreadLinks),
            createElement(ChatsPage),
          ),
        }),
      ),
    )));

    await click("Send");
    expect(post).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Nexus couldn't finish that response.");
    expect(container.textContent).not.toContain("Thinking…");

    await click("Other chat");
    reopenHistoryRequested = true;
    await click("Reopen chat");
    expect(container.textContent).not.toContain("Send");
    expect(reopenHistory).toBeDefined();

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
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
    vi.unstubAllGlobals();
  }
});
