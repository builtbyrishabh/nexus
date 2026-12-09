// @vitest-environment happy-dom
import { gunzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";

vi.mock("~/env", () => ({
  env: { NEXT_PUBLIC_POSTHOG_KEY: undefined, NEXT_PUBLIC_POSTHOG_HOST: "https://posthog.invalid" },
}));

it("keeps campaign and Google search sentinels out of real browser SDK transport payloads", async () => {
  const sentinel = "PRIVATE_CAMPAIGN_SEARCH_SENTINEL";
  window.history.replaceState(null, "", `/chats?utm_term=${sentinel}#${sentinel}`);
  vi.spyOn(document, "referrer", "get").mockReturnValue(`https://www.google.com/search?q=${sentinel}`);
  const bodies: string[] = [];
  const beaconBodies: Promise<void>[] = [];
  async function readBody(body: BodyInit) {
    const bytes = new Uint8Array(await new Response(body).arrayBuffer());
    return bytes[0] === 0x1f && bytes[1] === 0x8b
      ? gunzipSync(bytes).toString("utf8")
      : new TextDecoder().decode(bytes);
  }
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (_input, options) => {
    if (options?.body) bodies.push(await readBody(options.body));
    return new Response("{}", { status: 200 });
  }));
  vi.spyOn(navigator, "sendBeacon").mockImplementation((_url, data) => {
    if (data) beaconBodies.push(readBody(data).then((body) => { bodies.push(body); }));
    return true;
  });
  const { browserConfig } = await import("~/lib/telemetry/browser");
  const { PostHog } = await import("posthog-js/dist/module.no-external");
  const posthog = new PostHog();
  const incoming: { event: string; properties: Record<string, unknown> }[] = [];
  posthog.init("phc_privacy_test", {
    ...browserConfig,
    // The SDK's native test option permits happy-dom's navigator.webdriver.
    opt_out_useragent_filter: true,
    before_send: (event) => {
      if (event) incoming.push(event);
      return browserConfig.before_send(event);
    },
  });
  try {
    await vi.waitFor(() => expect(bodies.join("\n")).toContain('"event":"$pageview"'));
    // Prove the real SDK encountered the leak inputs, rather than testing an empty capture.
    expect(posthog.get_property("$user_state")).toBe("anonymous");
    posthog.capture("answer_copied", { thread_id: "thread-1", message_id: "message-1" });
    expect(posthog.getSessionProperty("ph_keyword")).toBe(sentinel);
    posthog.identify("user-1");
    await vi.waitFor(() => expect(bodies.join("\n")).toContain('"event":"$identify"'));
    posthog.capture("citation_opened", { thread_id: "thread-1", message_id: "message-1", placement: "inline" });
    await posthog.shutdown();
    await Promise.all(beaconBodies);
    expect(bodies.length).toBeGreaterThan(0);
    const serialized = bodies.join("\n");
    for (const event of ["$pageview", "answer_copied", "$identify", "citation_opened"]) {
      expect(serialized).toContain(`"event":"${event}"`);
    }
    for (const event of ["$pageview", "answer_copied", "citation_opened"]) {
      expect(incoming.find((item) => item.event === event)?.properties).toMatchObject({
        $session_entry_utm_term: sentinel,
        ph_keyword: sentinel,
        $session_entry_ph_keyword: sentinel,
      });
    }
    expect(serialized).toContain("thread-1");
    expect(serialized).toContain("$anon_distinct_id");
    expect(serialized).not.toContain(sentinel);
    expect(serialized).not.toMatch(/\$session_entry_|utm_|ph_keyword|\$search_engine|\$initial_|\$set/);
  } finally {
    await posthog.shutdown();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
