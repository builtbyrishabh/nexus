// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("~/lib/telemetry/client", () => ({ captureRenderError: vi.fn() }));

import { ErrorRecovery } from "~/app/_components/error-recovery";

it("moves focus to the error heading on mount", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(ErrorRecovery, {
      error: new Error("render failed"),
      reset: vi.fn(),
      source: "error_boundary",
    })));
    const heading = container.querySelector("h1");
    expect(heading?.textContent).toBe("Something went wrong");
    expect(document.activeElement).toBe(heading);
    expect(heading?.tabIndex).toBe(-1);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
