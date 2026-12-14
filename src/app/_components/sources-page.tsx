"use client";

import { Show, useAuth, useUser } from "@clerk/nextjs";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  CirclePlay,
  ExternalLink,
  Library,
  Loader2,
  LogIn,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { createParser, parseAsString, useQueryStates } from "nuqs";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Progress } from "~/components/ui/progress";
import {
  ALREADY_INDEXED_LABEL,
  countLabel,
  creatorKey,
  importStatusLabel,
  importItemError,
  isActiveImport,
  queuedLabel,
  queuedPhrase,
} from "~/app/_components/source-view";
import {
  canonicalYouTubeUrl,
  channelId,
  isSecureYouTubeVideoUrl,
  parseYouTubeScope,
  youTubeScopeSchema,
} from "~/lib/youtube-url";
import { useBrowserImport } from "./use-browser-import";
import { extensionIdSchema, importJobIdSchema } from "~/lib/browser-import";
import { canRetryImport } from "~/server/domain/channel-import";
import { api } from "~/trpc/react";

const importQuery = {
  import: parseAsString,
  ext: createParser({ parse: (value) => extensionIdSchema.safeParse(value).data ?? null, serialize: (value) => value }),
  job: createParser({
    parse: (value) => importJobIdSchema.safeParse(value).data ?? null,
    serialize: (value) => value,
  }),
};

/** User-owned source library plus the durable YouTube import workflow. */
export function SourcesPage() {
  const utils = api.useUtils();
  const { isSignedIn, userId } = useAuth();
  const [scope, setScope] = useState("");
  const [sourceError, setSourceError] = useState<string | null>(null);
  // Set when the user leaves a Chrome handoff, so the manual field mounts focused.
  const [focusManualField, setFocusManualField] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(true);
  const [activeCreator, setActiveCreator] = useState("all");
  const [{ import: linkedInput, job: selectedJobId, ext: linkedExtension }, setImportQuery] =
    useQueryStates(importQuery);
  const [extensionId, setExtensionId] = useState<string | null>(null);
  // The count field's raw text; null shows the maximum. The form validates it natively on submit.
  const [importCount, setImportCount] = useState<string | null>(null);
  useEffect(() => {
    // Remembering the extension is best-effort: denied storage must not take down manual imports.
    try {
      const saved = extensionIdSchema.safeParse(linkedExtension ?? localStorage.getItem("nexus-extension-id"));
      if (!saved.success) return;
      setExtensionId(saved.data);
      localStorage.setItem("nexus-extension-id", saved.data);
    } catch {}
  }, [linkedExtension]);
  const browser = useBrowserImport(extensionId, userId, (jobId) => {
    void setImportQuery({ import: null, job: jobId });
  });
  const capacity = api.imports.capacity.useQuery(undefined, { enabled: Boolean(isSignedIn) });
  const handoff = linkedInput ? canonicalYouTubeUrl(linkedInput) : null;
  const handoffTarget = handoff ? parseYouTubeScope(handoff) : null;
  const maximumBrowserCount = Math.min(capacity.data?.remaining ?? 0, browser.discovery?.videoIds.length ?? 0);
  const returnParams = new URLSearchParams();
  const pendingSource = handoff ?? canonicalYouTubeUrl(scope);
  if (pendingSource) returnParams.set("import", pendingSource);
  if (selectedJobId) returnParams.set("job", selectedJobId);
  const returnExtension = linkedExtension ?? extensionId;
  if (returnExtension) returnParams.set("ext", returnExtension);
  const returnUrl = returnParams.size ? `/sources?${returnParams}` : "/sources";

  const discoveryTarget = useRef<string | null>(null);
  // "Try again" after a failed lookup refreshes capacity and bumps this, so the same target is looked up once more.
  const [lookupAttempt, setLookupAttempt] = useState(0);
  useEffect(() => { discoveryTarget.current = null; }, [userId]);
  useEffect(() => {
    // A lookup waits for a capacity refresh, so it never skips against a stale library.
    if (!handoff || !isSignedIn || !extensionId || !capacity.data || capacity.isFetching || browser.busy) return;
    // Library changes (a removal, a finished import, another tab taking the last slot) drop the old
    // lookup and its error, then look up again against the new skip list while a slot remains.
    const key = `${userId}:${handoff}:${extensionId}:${capacity.data.used}:${capacity.data.skipIds.length}:${lookupAttempt}`;
    if (discoveryTarget.current === key) return;
    discoveryTarget.current = key;
    browser.clearDiscovery(); setImportCount(null);
    const target = parseYouTubeScope(handoff);
    if (capacity.data.remaining > 0) {
      if (target?.kind === "video") void browser.resolveVideo(target.id, capacity.data.skipIds);
      else void browser.discover(handoff, capacity.data.remaining, capacity.data.skipIds);
    }
  }, [handoff, isSignedIn, extensionId, capacity.data, capacity.isFetching, browser, userId, lookupAttempt]);
  const sources = api.imports.sources.useQuery();
  // Poll every active job from persisted state, so a reload keeps following an accepted upload.
  const jobs = api.imports.list.useQuery(undefined, {
    refetchInterval: (query) =>
      query.state.data?.some((job) => isActiveImport(job.status)) ? 2_500 : false,
  });
  const selectedJob = api.imports.byId.useQuery(
    { jobId: selectedJobId ?? "00000000-0000-4000-8000-000000000000" },
    {
      enabled: Boolean(isSignedIn && selectedJobId),
      refetchInterval: (query) =>
        query.state.data && isActiveImport(query.state.data.status) ? 2_500 : false,
    },
  );

  const startImport = api.imports.start.useMutation({
    onSuccess: ({ jobId }) => {
      void setImportQuery({ import: null, job: jobId });
      setSourceError(null);
      setScope("");
      void utils.imports.list.invalidate();
    },
  });
  // Zod 4 types untyped field errors as `{}`; widen them to read the `scope` message.
  const importFieldErrors: Partial<Record<string, string[]>> | undefined =
    startImport.error?.data?.zodError?.fieldErrors;
  const retryImport = api.imports.retryFailures.useMutation({
    onSuccess: ({ jobId }) => {
      void utils.imports.byId.invalidate({ jobId });
      void utils.imports.list.invalidate();
    },
  });
  const removeSource = api.imports.removeSource.useMutation({
    onSuccess: () => {
      void utils.imports.sources.invalidate();
      void utils.imports.capacity.invalidate();
    },
  });

  // The library and its capacity change whenever a video settles or a job ends, on either import path.
  const settled = jobs.data
    ?.map((job) => `${job.id}:${job.status}:${job.summary.ingested + job.summary.skipped + job.summary.failed}`)
    .join();
  const lastSettled = useRef(settled);
  useEffect(() => {
    if (settled === lastSettled.current) return;
    const firstLoad = lastSettled.current === undefined;
    lastSettled.current = settled;
    if (firstLoad) return;
    void utils.imports.sources.invalidate();
    void utils.imports.capacity.invalidate();
  }, [settled, utils]);

  /** Drop only the Chrome handoff target; any selected job stays open. */
  function discardHandoff() {
    setSourceError(null);
    startImport.reset();
    setFocusManualField(true);
    browser.clearDiscovery();
    discoveryTarget.current = null;
    void setImportQuery({ import: null });
  }

  function submitScope() {
    const parsed = youTubeScopeSchema.safeParse(scope);
    if (!parsed.success) {
      setSourceError(parsed.error.issues[0]?.message ?? "Enter a YouTube source.");
      return;
    }
    setSourceError(null);
    startImport.mutate({ scope: parsed.data });
  }

  // Group the library into one tab per creator so a long list stays scoped.
  const creators = useMemo(() => {
    const map = new Map<string, { key: string; label: string; count: number }>();
    for (const source of sources.data ?? []) {
      const key = creatorKey(source);
      const existing = map.get(key);
      if (existing) existing.count += 1;
      else
        map.set(key, {
          key,
          label: source.author ?? source.creatorHandle ?? "YouTube",
          count: 1,
        });
    }
    return [...map.values()];
  }, [sources.data]);

  // Fall back to "all" if the active creator was just removed.
  const shownCreator = creators.some((c) => c.key === activeCreator)
    ? activeCreator
    : "all";
  const librarySources =
    shownCreator === "all"
      ? sources.data ?? []
      : (sources.data ?? []).filter((s) => creatorKey(s) === shownCreator);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-4 py-8 md:px-8 md:py-10">
        <div className="mb-8">
          <h1 className="text-3xl font-semibold tracking-tight">Library</h1>
          <p className="mt-2 max-w-2xl text-muted-foreground">
            Add YouTube videos and channels to your library, follow import progress, and manage
            what Nexus can use in answers.
          </p>
        </div>

        <section className="rounded-2xl border bg-card p-5 shadow-sm md:p-6">
          <div className="mb-4 flex items-start gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <Plus className="size-5" />
            </div>
            <div>
              <h2 className="font-semibold">Add a YouTube source</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {handoff
                  ? "Confirm the source you opened from YouTube."
                  : "Paste a video link, channel URL, @handle, or channel ID."}
              </p>
            </div>
          </div>

          {handoff && (
            <ChromeImport
              url={handoff}
              returnUrl={returnUrl}
              pending={browser.busy}
              disabled={!extensionId || !capacity.data || capacity.data.remaining === 0 || !browser.discovery?.videoIds.length}
              discovery={browser.discovery}
              maximum={maximumBrowserCount}
              count={importCount}
              onCount={setImportCount}
              onImport={() => void browser.start(handoff, handoffTarget?.kind === "video" ? 1 : Number(importCount ?? maximumBrowserCount))}
              onUseAnotherSource={discardHandoff}
            />
          )}

          {/* Imports need an account; guests browse the shared catalog below. */}
          <Show when="signed-in">
            {handoff && !extensionId && <p role="alert" className="mt-3 text-sm text-muted-foreground">Update or reload the Nexus extension and open this source from Chrome again.</p>}
            {handoff && handoffTarget?.kind === "video" && browser.discovery?.skipped === 1 && <p className="mt-3 text-sm text-muted-foreground">This video is already in your library.</p>}
            {capacity.isLoading && <p className="mt-3 text-sm text-muted-foreground">Checking your library limit…</p>}
            {capacity.error && <p role="alert" className="mt-3 text-sm text-destructive">Could not load your library limit. <button className="underline" onClick={() => void capacity.refetch()}>Try again</button></p>}
            {capacity.data && <p className="mt-3 text-sm text-muted-foreground">{capacity.data.used} of {countLabel(capacity.data.limit, "library video")} used · {countLabel(capacity.data.remaining, "slot")} available. {capacity.data.remaining === 0 && <a href="https://github.com/builtbyrishabh/nexus#run-locally" className="underline">Remove a video or raise your self-hosted limit.</a>}</p>}
            {browser.error && <p role="alert" className="mt-3 text-sm text-destructive">{browser.error} {handoff && <button className="underline" onClick={() => { void capacity.refetch(); setLookupAttempt((attempt) => attempt + 1); }}>Try again</button>}</p>}
            {!handoff && (
              <form
                className="flex flex-col gap-2 sm:flex-row"
                onSubmit={(event) => {
                  event.preventDefault();
                  submitScope();
                }}
              >
                <Input
                  value={scope}
                  onChange={(event) => {
                    setScope(event.currentTarget.value);
                    setSourceError(null);
                    if (startImport.isError) startImport.reset();
                  }}
                  name="scope"
                  autoComplete="off"
                  autoFocus={focusManualField}
                  placeholder="https://youtube.com/@creator"
                  aria-label="YouTube channel, handle, or video"
                  aria-invalid={sourceError !== null}
                  aria-describedby={sourceError ? "youtube-source-error" : undefined}
                  disabled={startImport.isPending}
                  className="h-10 flex-1"
                />
                <Button type="submit" disabled={!scope.trim() || startImport.isPending} className="h-10">
                  {startImport.isPending && <Loader2 className="motion-safe:animate-spin" aria-hidden />}
                  {startImport.isPending ? "Starting import…" : "Start import"}
                </Button>
              </form>
            )}

            {sourceError && (
              <p id="youtube-source-error" role="alert" className="mt-3 flex items-start gap-2 text-sm text-destructive">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {sourceError}
              </p>
            )}

            {startImport.error && (
              <div role="alert" className="mt-3 space-y-2 text-sm text-destructive">
                <p>{importFieldErrors?.scope?.[0] ?? startImport.error.message}</p>
                {startImport.error.data?.code === "UNAUTHORIZED" && (
                  <ImportSignIn returnUrl={returnUrl} />
                )}
              </div>
            )}
          </Show>
          <Show when="signed-out">
            {!handoff && <ImportSignIn returnUrl={returnUrl} />}
          </Show>
        </section>

        <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(18rem,0.8fr)]">
          <section>
            <button
              type="button"
              aria-expanded={libraryOpen}
              aria-controls="source-library"
              onClick={() => setLibraryOpen((open) => !open)}
              className="mb-3 flex w-full items-center gap-2 rounded-lg text-left"
            >
              <h2 className="text-lg font-semibold">Your library</h2>
              {sources.data && (
                <span className="ml-auto text-sm text-muted-foreground">
                  {countLabel(sources.data.length, "video")}
                </span>
              )}
              <ChevronDown
                className={`size-4 shrink-0 text-muted-foreground transition-transform ${libraryOpen ? "rotate-180" : ""}`}
              />
            </button>

            {libraryOpen && (
              <div id="source-library">
                {removeSource.error && (
                  <p className="mb-3 text-sm text-destructive">
                    {removeSource.error.message}
                  </p>
                )}

                {sources.isLoading ? (
                  <div className="h-36 animate-pulse rounded-2xl bg-muted" />
                ) : sources.error ? (
                  <QueryError
                    message="Nexus could not load your source library."
                    onRetry={() => void sources.refetch()}
                  />
                ) : sources.data?.length ? (
                  <>
                    {creators.length > 1 && (
                      <div className="mb-3 flex flex-wrap gap-2">
                        <CreatorTab
                          label="All"
                          count={sources.data.length}
                          active={shownCreator === "all"}
                          onClick={() => setActiveCreator("all")}
                        />
                        {creators.map((creator) => (
                          <CreatorTab
                            key={creator.key}
                            label={creator.label}
                            count={creator.count}
                            active={shownCreator === creator.key}
                            onClick={() => setActiveCreator(creator.key)}
                          />
                        ))}
                      </div>
                    )}
                    <div
                      key={shownCreator}
                      className="max-h-[28rem] overflow-y-auto rounded-2xl border bg-card"
                    >
                      {librarySources.map((source, index) => (
                      <div
                        key={source.id}
                        className={`flex items-center gap-3 p-4 ${index ? "border-t" : ""}`}
                      >
                        <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-red-500/10 text-red-600 dark:text-red-400">
                          <CirclePlay className="size-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{source.title}</p>
                          <p className="mt-1 truncate text-xs text-muted-foreground">
                            {source.author ?? source.creatorHandle ?? "YouTube"}
                            {source.isPublic ? " · Public library" : ""}
                          </p>
                        </div>
                        {isSecureYouTubeVideoUrl(source.url) && (
                          <Button asChild variant="ghost" size="icon-sm">
                            <a
                              href={source.url}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`Open ${source.title}`}
                            >
                              <ExternalLink />
                            </a>
                          </Button>
                        )}
                        {!source.isPublic && (
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Remove ${source.title}`}
                              >
                                <Trash2 />
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Remove this source?</AlertDialogTitle>
                                <AlertDialogDescription>
                                  Nexus will stop using “{source.title}” in future answers.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Keep source</AlertDialogCancel>
                                <AlertDialogAction
                                  variant="destructive"
                                  onClick={() =>
                                    removeSource.mutate({ sourceId: source.id })
                                  }
                                >
                                  Remove source
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        )}
                      </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="rounded-2xl border border-dashed p-8 text-center">
                    <Library className="mx-auto size-8 text-muted-foreground" />
                    <p className="mt-3 font-medium">Add your first source</p>
                    <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
                      Import a creator above, then ask questions across their latest videos.
                    </p>
                  </div>
                )}
              </div>
            )}
          </section>

          <section>
            <h2 className="mb-3 text-lg font-semibold">Recent imports</h2>
            {jobs.isLoading ? (
              <div className="h-36 animate-pulse rounded-2xl bg-muted" />
            ) : jobs.error ? (
              <QueryError
                message="Nexus could not load your recent imports."
                onRetry={() => void jobs.refetch()}
              />
            ) : jobs.data?.length ? (
              <div className="space-y-3">
                {jobs.data.map((job) => {
                  const finished =
                    job.summary.ingested + job.summary.skipped + job.summary.failed;
                  const progress = job.summary.discovered
                    ? (finished / job.summary.discovered) * 100
                    : job.status === "queued"
                      ? 4
                      : 12;
                  const active = isActiveImport(job.status);

                  return (
                    <button
                      key={job.id}
                      type="button"
                      onClick={() => { void setImportQuery({ job: job.id }); }}
                      className="w-full rounded-2xl border bg-card p-4 text-left transition hover:border-primary/40"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <p className="truncate text-sm font-medium">
                          {job.creatorHandle && !channelId.test(job.creatorHandle) ? `@${job.creatorHandle}` : job.scope}
                        </p>
                        <span className="flex items-center gap-1 text-xs text-muted-foreground">
                          {active ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : job.status === "completed" ? (
                            <CheckCircle2 className="size-3 text-emerald-500" />
                          ) : (
                            <AlertCircle className="size-3 text-destructive" />
                          )}
                          {importStatusLabel(job)}
                        </span>
                      </div>
                      <Progress value={progress} className="mt-3" />
                      <p className="mt-2 text-xs text-muted-foreground">
                        {job.summary.ingested} ready · {job.summary.skipped}{" "}
                        {ALREADY_INDEXED_LABEL} · {job.summary.processing} indexing ·{" "}
                        {job.summary.queued} {queuedPhrase(job.inputMode)} · {job.summary.failed} failed
                      </p>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">
                Accepted captions keep indexing if you leave. Resume capture here for videos still waiting for Chrome.
              </div>
            )}
          </section>
        </div>

        {isSignedIn && selectedJobId && selectedJob.isPending && (
          <div className="mt-8 h-36 animate-pulse rounded-2xl bg-muted" />
        )}

        {isSignedIn && selectedJobId && selectedJob.data && (
          <section className="mt-8 rounded-2xl border bg-card p-5 md:p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Import details
                </p>
                <h2 className="mt-1 text-lg font-semibold">
                  {selectedJob.data.scope}
                </h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {selectedJob.data.inputMode === "browser" && selectedJob.data.summary.queued > 0 && (
                  <Button variant="outline" onClick={() => void browser.resume(selectedJobId)} disabled={browser.busy}>Resume capture</Button>
                )}
                {canRetryImport(selectedJob.data.status, selectedJob.data.summary.failed, selectedJob.data.inputMode) && (
                  <Button variant="outline" onClick={() => selectedJob.data.inputMode === "browser"
                    ? void browser.resume(selectedJobId, true) : retryImport.mutate({ jobId: selectedJobId })}
                    disabled={retryImport.isPending || browser.busy}>
                    <RefreshCw className={retryImport.isPending ? "animate-spin" : ""} />
                    {selectedJob.data.status === "queued" ? "Relaunch queued job" : "Retry failed videos"}
                  </Button>
                )}
              </div>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {Object.entries(selectedJob.data.summary).map(([label, value]) => (
                <div key={label} className="rounded-xl bg-muted/60 p-3">
                  <p className="text-xl font-semibold tabular-nums">{value}</p>
                  <p className="mt-1 text-xs text-muted-foreground first-letter:uppercase">
                    {label === "skipped" ? ALREADY_INDEXED_LABEL : label === "ingested" ? "Ready" : label === "queued" ? queuedLabel(selectedJob.data.inputMode) : label === "processing" ? "Indexing" : label}
                  </p>
                </div>
              ))}
            </div>

            {selectedJob.data.error && (
              <p className="mt-4 rounded-xl bg-destructive/5 p-3 text-sm text-destructive">
                {selectedJob.data.error}
              </p>
            )}

            {retryImport.error && (
              <p className="mt-3 text-sm text-destructive">
                {retryImport.error.message}
              </p>
            )}

            {selectedJob.data.items.some((item) => item.status === "failed") && (
              <div className="mt-5 space-y-2">
                <h3 className="text-sm font-semibold">Needs attention</h3>
                {selectedJob.data.items
                  .filter((item) => item.status === "failed")
                  .map((item) => (
                    <div key={item.id} className="rounded-xl border p-3 text-sm">
                      <p className="font-medium">{item.title ?? item.videoId}</p>
                      <p className="mt-1 text-xs text-destructive">
                        {importItemError(item.error)}
                      </p>
                    </div>
                  ))}
              </div>
            )}
          </section>
        )}

        {isSignedIn && selectedJobId && selectedJob.error && (
          <section className="mt-8 rounded-2xl border bg-card p-5 md:p-6">
            <QueryError
              message="Nexus could not load this import's details."
              onRetry={() => void selectedJob.refetch()}
            />
          </section>
        )}
      </div>
    </div>
  );
}

function ImportSignIn({ returnUrl }: { returnUrl: string }) {
  return (
    <Button asChild className="h-10">
      <Link href={{ pathname: "/sign-in", query: { redirect_url: returnUrl } }}>
        <LogIn aria-hidden />
        Sign in to import
      </Link>
    </Button>
  );
}

/** Confirms the source the Chrome extension opened, or asks a guest to sign in first. */
function ChromeImport({
  url,
  returnUrl,
  pending,
  onImport,
  onUseAnotherSource,
  disabled, discovery, maximum, count, onCount,
}: {
  url: string;
  returnUrl: string;
  pending: boolean;
  disabled: boolean;
  discovery: import("~/lib/browser-import").BrowserDiscovery | null;
  maximum: number;
  count: string | null;
  onCount: (count: string) => void;
  onImport: () => void;
  onUseAnotherSource: () => void;
}) {
  const { user } = useUser();
  const account = user?.primaryEmailAddress?.emailAddress ?? user?.fullName;
  const isVideo = parseYouTubeScope(url)?.kind === "video";

  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-muted/40 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-1">
        <p className="font-medium">
          {isVideo ? "Current YouTube video" : discovery?.creator.author ?? "Latest new YouTube videos"}
        </p>
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="block break-all text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          {url}
        </a>
        <Show when="signed-in">
          {account && (
            <p className="break-words text-sm text-muted-foreground">Importing into {account}</p>
          )}
        </Show>
        <Show when="signed-out">
          <p className="text-sm text-muted-foreground">Sign in, then confirm the import here.</p>
        </Show>
      </div>
      {/* Submitting validates the count natively: a whole number from 1 to the maximum. */}
      <form
        className="flex shrink-0 flex-col gap-2"
        onSubmit={(event) => { event.preventDefault(); onImport(); }}
      >
        {!isVideo && discovery && <>
          <p role="status" className="text-sm text-muted-foreground">Found {countLabel(discovery.videoIds.length, "new video")} · skipped {discovery.skipped} already in your library</p>
          {maximum > 0 ? <label className="space-y-1 text-sm">Videos to import
            <Input type="number" inputMode="numeric" required min={1} max={maximum} step={1} value={count ?? maximum}
              onChange={(event) => onCount(event.currentTarget.value)} />
          </label> : discovery.exhausted && !discovery.videoIds.length && <p className="text-sm text-muted-foreground">{discovery.skipped ? "You already have every video from this channel." : "This channel has no videos to import."}</p>}
        </>}

        <Show when="signed-in">
          <Button type="submit" className="h-10" disabled={pending || disabled}>
            {pending && <Loader2 className="motion-safe:animate-spin" aria-hidden />}
            {pending ? discovery ? "Starting import…" : isVideo ? "Checking video…" : "Finding new videos…" : isVideo ? "Import video" : "Import latest videos"}
          </Button>
        </Show>
        <Show when="signed-out">
          <ImportSignIn returnUrl={returnUrl} />
        </Show>
        <Button
          type="button"
          variant="outline"
          className="h-10"
          onClick={onUseAnotherSource}
          disabled={pending}
        >
          Use another source
        </Button>
      </form>
    </div>
  );
}

function CreatorTab({
  label,
  count,
  active,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition ${
        active
          ? "border-transparent bg-primary/10 text-primary"
          : "border-border bg-card text-muted-foreground hover:text-foreground"
      }`}
    >
      {label}
      <span className="text-xs opacity-60">{count}</span>
    </button>
  );
}

function QueryError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="rounded-2xl border border-destructive/25 bg-destructive/5 p-5">
      <p className="flex items-center gap-2 text-sm text-destructive">
        <AlertCircle className="size-4" /> {message}
      </p>
      <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
        <RefreshCw /> Try again
      </Button>
    </div>
  );
}
