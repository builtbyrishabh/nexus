import { afterEach, describe, expect, it, vi } from "vitest";

import { codexFetch } from "~/server/evals/judge-model";

const sse = [
  'data: {"type":"response.created"}',
  "",
  'data: {"type":"response.completed","response":{"id":"r1","output":[]}}',
  "",
].join("\n");

describe("codexFetch", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("forces stateless streaming and returns the completed response as JSON", async () => {
    const upstream = vi.fn(async () => new Response(sse));
    vi.stubGlobal("fetch", upstream);

    const response = await codexFetch("http://proxy/responses", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-6-luna" }),
    });

    expect(await response.json()).toEqual({ id: "r1", output: [] });
    const [, init] = upstream.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      model: "gpt-6-luna",
      store: false,
      stream: true,
    });
  });

  it("passes a requested stream through untouched", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(sse)));

    const response = await codexFetch("http://proxy/responses", {
      method: "POST",
      body: JSON.stringify({ stream: true }),
    });

    expect(await response.text()).toBe(sse);
  });
});
