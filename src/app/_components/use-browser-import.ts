"use client";

import { useEffect, useRef, useState } from "react";
import { browserRequestSchema, browserResponseSchema, extensionIdSchema, type BrowserDiscovery } from "~/lib/browser-import";
import type { z } from "zod";
import { api } from "~/trpc/react";

const extensionHelp = "Update or reload the Nexus extension, then reload this page to resume capture.";

async function messageExtension(extensionId: string | null, request: z.infer<typeof browserRequestSchema>) {
  if (!extensionId || !extensionIdSchema.safeParse(extensionId).success || typeof chrome === "undefined" || !chrome.runtime?.sendMessage) throw new Error(extensionHelp);
  const response = await new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(extensionHelp)), 30_000);
    chrome.runtime.sendMessage(extensionId, request, (response: unknown) => {
      clearTimeout(timer);
      if (chrome.runtime.lastError) reject(new Error(extensionHelp));
      else resolve(response);
    });
  });
  const parsed = browserResponseSchema.safeParse(response);
  if (!parsed.success) throw new Error(extensionHelp);
  return parsed.data;
}

/** The signed-in page owns serial acquisition; only accepted uploads survive closing Chrome. */
export function useBrowserImport(extensionId: string | null, userId: string | null | undefined, onJob: (jobId: string) => void) {
  const utils = api.useUtils();
  const start = api.imports.startBrowserImport.useMutation();
  const upload = api.imports.uploadCapture.useMutation();
  const failure = api.imports.captureFailed.useMutation();
  const retry = api.imports.retryFailures.useMutation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<Record<string, string[]>>({});
  const [discovery, setDiscovery] = useState<BrowserDiscovery | null>(null);
  const liveUser = useRef(userId);
  liveUser.current = userId;
  const running = useRef(false);
  const generation = useRef(0);
  useEffect(() => { generation.current++; setDiscovery(null); setAccepted({}); }, [userId]);
  useEffect(() => () => { generation.current++; }, []);

  async function refresh(jobId: string) {
    await Promise.all([utils.imports.byId.invalidate({ jobId }), utils.imports.list.invalidate(), utils.imports.capacity.invalidate(), utils.imports.sources.invalidate()]);
  }

  function observe(jobId: string, items: readonly { id: string; status: string }[]) {
    setAccepted((current) => {
      const previous = current[jobId];
      if (!previous) return current;
      const queued = previous.filter((id) => items.some((item) => item.id === id && item.status === "queued"));
      return queued.length === previous.length ? current : { ...current, [jobId]: queued };
    });
  }

  async function guarded(work: (active: () => boolean) => Promise<void>) {
    if (running.current || !userId) return;
    running.current = true; setBusy(true); setError(null);
    const owner = userId, version = generation.current;
    const active = () => liveUser.current === owner && generation.current === version;
    try { await work(active); } catch (error) {
      if (active()) setError(error instanceof Error ? error.message : "Browser import failed");
    } finally { running.current = false; setBusy(false); }
  }

  async function loop(jobId: string, active: () => boolean) {
    if (!active()) return;
    const job = await utils.imports.byId.fetch({ jobId }, { staleTime: 0 });
    if (job.inputMode !== "browser") throw new Error("This import does not use browser capture");
    for (const item of job.items) {
      if (!active()) return;
      if (item.status !== "queued") continue;
      const response = await messageExtension(extensionId, { type: "capture", videoId: item.videoId });
      if (!active()) return;
      try {
        if (!response.ok) {
          await failure.mutateAsync({ jobId, itemId: item.id, error: response.error });
        } else {
          if (response.type !== "capture") throw new Error(extensionHelp);
          await upload.mutateAsync({ jobId, itemId: item.id, capture: response.capture });
          // Keep polling through the last upload until its queued → processing claim is visible.
          if (active()) setAccepted((current) => ({ ...current, [jobId]: [...(current[jobId] ?? []), item.id] }));
        }
      } finally {
        if (active()) await refresh(jobId);
      }

    }
  }

  return {
    busy, error, discovery, accepted, observe,
    clearDiscovery() { setDiscovery(null); setError(null); },
    resolveVideo(videoId: string, skipIds: string[]) {
      return guarded(async (active) => {
        const response = await messageExtension(extensionId, { type: "resolve", videoId });
        if (!response.ok) throw new Error(`Video lookup failed (${response.error}). Try again.`);
        if (response.type !== "resolve") throw new Error(extensionHelp);
        if (active()) setDiscovery({ creator: response.video, videoIds: skipIds.includes(videoId) ? [] : [videoId], skipped: skipIds.includes(videoId) ? 1 : 0, exhausted: true });
      });
    },
    discover(scope: string, limit: number, skipIds: string[]) {
      return guarded(async (active) => {
        const response = await messageExtension(extensionId, { type: "discover", scope, limit, skipIds });
        if (!response.ok) throw new Error(`Channel discovery failed (${response.error}). Try again.`);
        if (response.type !== "discover") throw new Error(extensionHelp);
        if (active()) setDiscovery(response.discovery);
      });
    },
    start(scope: string, count: number) {
      return guarded(async (active) => {
        const selection = discovery;
        if (!selection || !active()) return;
        const job = await start.mutateAsync({ scope, videoIds: selection.videoIds.slice(0, count), creator: selection.creator });
        if (!active()) return;
        onJob(job.jobId);
        await refresh(job.jobId);
        await loop(job.jobId, active);
      });
    },
    resume(jobId: string, retryFailed = false) {
      return guarded(async (active) => {
        if (retryFailed) {
          try { await retry.mutateAsync({ jobId }); } finally { if (active()) await refresh(jobId); }
        }
        await loop(jobId, active);
      });
    },
  };
}
