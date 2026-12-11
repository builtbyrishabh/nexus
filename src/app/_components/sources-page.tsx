"use client";

import { Show, SignInButton, useUser } from "@clerk/nextjs";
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
import { parseAsString, useQueryStates } from "nuqs";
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
  importStatusLabel,
  isActiveImport,
} from "~/app/_components/source-view";
import { youTubeScopeSchema } from "~/lib/youtube-import-input";
import {
  canonicalYouTubeUrl,
  isSecureYouTubeVideoUrl,
  parseYouTubeScope,
} from "~/lib/youtube-url";
import { CHANNEL_IMPORT_LIMIT } from "~/server/domain/channel-import";
import { api, type RouterOutputs } from "~/trpc/react";

type ImportPreview = RouterOutputs["imports"]["preview"];
const importQuery = { import: parseAsString, job: parseAsString };

/** User-owned source library plus the durable YouTube import workflow. */
export function SourcesPage() {
  const utils = api.useUtils();
  const [scope, setScope] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(true);
  const [activeCreator, setActiveCreator] = useState("all");
  const [{ import: linkedInput, job: selectedJobId }, setImportQuery] =
    useQueryStates(importQuery);
  const handoff = linkedInput ? canonicalYouTubeUrl(linkedInput) : null;
  const returnUrl = handoff
    ? `/sources?${new URLSearchParams({ import: handoff })}`
    : "/sources";
  const activeJobIds = useRef(new Set<string>());

  const sources = api.imports.sources.useQuery();
  const jobs = api.imports.list.useQuery(undefined, {
    refetchInterval: (query) =>
      query.state.data?.some((job) => isActiveImport(job.status))
        ? 2_500
        : false,
  });
  const selectedJob = api.imports.byId.useQuery(
    { jobId: selectedJobId ?? "00000000-0000-4000-8000-000000000000" },
    {
      enabled: Boolean(selectedJobId),
      refetchInterval: (query) =>
        query.state.data && isActiveImport(query.state.data.status)
          ? 2_500
          : false,
    },
  );

  const startImport = api.imports.start.useMutation({
    onSuccess: ({ jobId }) => {
      activeJobIds.current.add(jobId);
      void setImportQuery({ import: null, job: jobId });
      setPreview(null);
      setScope("");
      void utils.imports.list.invalidate();
    },
  });
  // Zod 4 types untyped field errors as `{}`; widen them to read the `scope` message.
  const importFieldErrors: Partial<Record<string, string[]>> | undefined =
    startImport.error?.data?.zodError?.fieldErrors;
  const retryImport = api.imports.retryFailures.useMutation({
    onSuccess: ({ jobId }) => {
      activeJobIds.current.add(jobId);
      void utils.imports.byId.invalidate({ jobId });
      void utils.imports.list.invalidate();
    },
  });
  const removeSource = api.imports.removeSource.useMutation({
    onSuccess: () => {
      void utils.imports.sources.invalidate();
    },
  });

  useEffect(() => {
    if (!jobs.data) return;
    const nextActiveIds = new Set(
      jobs.data
        .filter((job) => isActiveImport(job.status))
        .map((job) => job.id),
    );
    const importFinished = [...activeJobIds.current].some(
      (jobId) => !nextActiveIds.has(jobId),
    );
    activeJobIds.current = nextActiveIds;
    if (importFinished) void utils.imports.sources.invalidate();
  }, [jobs.data, utils.imports.sources]);

  async function resolveScope() {
    const parsed = youTubeScopeSchema.safeParse(scope);
    if (!parsed.success) {
      setPreview(null);
      setPreviewError(parsed.error.issues[0]?.message ?? "Enter a YouTube source.");
      return;
    }
    setPreviewing(true);
    setPreviewError(null);
    try {
      setPreview(await utils.imports.preview.fetch({ scope: parsed.data }));
    } catch (error) {
      setPreview(null);
      setPreviewError(
        error instanceof Error ? error.message : "Could not resolve that YouTube source.",
      );
    } finally {
      setPreviewing(false);
    }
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
          <h1 className="text-3xl font-semibold tracking-tight">Sources</h1>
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

          {/* Imports need an account; guests browse the shared catalog below. */}
          <Show when="signed-in">
            {handoff ? (
              <ChromeImport
                url={handoff}
                pending={startImport.isPending}
                onImport={() => startImport.mutate({ scope: handoff })}
              />
            ) : (
              <form
                className="flex flex-col gap-2 sm:flex-row"
                onSubmit={(event) => {
                  event.preventDefault();
                  void resolveScope();
                }}
              >
                <Input
                  value={scope}
                  onChange={(event) => {
                    setScope(event.currentTarget.value);
                    setPreview(null);
                    setPreviewError(null);
                  }}
                  name="scope"
                  autoComplete="off"
                  placeholder="https://youtube.com/@creator"
                  aria-label="YouTube channel, handle, or video"
                  className="h-10 flex-1"
                />
                <Button type="submit" disabled={!scope.trim() || previewing} className="h-10">
                  {previewing
                    ? <Loader2 className="motion-safe:animate-spin" aria-hidden />
                    : <CirclePlay aria-hidden />}
                  {previewing ? "Loading source…" : "Preview source"}
                </Button>
              </form>
            )}

            {previewError && (
              <p role="alert" className="mt-3 flex items-start gap-2 text-sm text-destructive">
                <AlertCircle className="mt-0.5 size-4 shrink-0" /> {previewError}
              </p>
            )}

            {!handoff && preview && (
              <div className="mt-4 flex flex-col gap-4 rounded-xl border bg-muted/40 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium">
                    {preview.kind === "video" ? "YouTube video" : preview.displayName}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {preview.kind === "video"
                      ? preview.videoId
                      : `@${preview.creatorHandle} · up to ${preview.importLimit} latest videos`}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button variant="ghost" onClick={() => setPreview(null)}>
                    Cancel
                  </Button>
                  <Button
                    onClick={() => startImport.mutate({ scope: scope.trim() })}
                    disabled={startImport.isPending}
                  >
                    {startImport.isPending && (
                      <Loader2 className="motion-safe:animate-spin" aria-hidden />
                    )}
                    {startImport.isPending ? "Starting import…" : "Start import"}
                  </Button>
                </div>
              </div>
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
            <ImportSignIn returnUrl={returnUrl} />
          </Show>
        </section>

        <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(18rem,0.8fr)]">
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
                  {sources.data.length} {sources.data.length === 1 ? "video" : "videos"}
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
                          {job.creatorHandle ? `@${job.creatorHandle}` : job.scope}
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
                        {job.summary.ingested} indexed · {job.summary.processing} processing ·{" "}
                        {job.summary.failed} failed
                      </p>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">
                Your imports will appear here and continue even if you leave this page.
              </div>
            )}
          </section>
        </div>

        {selectedJobId && selectedJob.isPending && (
          <div className="mt-8 h-36 animate-pulse rounded-2xl bg-muted" />
        )}

        {selectedJobId && selectedJob.data && (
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
              {(selectedJob.data.status === "queued" ||
                selectedJob.data.status === "failed" ||
                (selectedJob.data.status === "completed" &&
                  selectedJob.data.summary.failed > 0)) && (
                <Button
                  variant="outline"
                  onClick={() => retryImport.mutate({ jobId: selectedJobId })}
                  disabled={retryImport.isPending}
                >
                  <RefreshCw className={retryImport.isPending ? "animate-spin" : ""} />
                  {selectedJob.data.status === "queued"
                    ? "Relaunch queued job"
                    : "Retry failed videos"}
                </Button>
              )}
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {Object.entries(selectedJob.data.summary).map(([label, value]) => (
                <div key={label} className="rounded-xl bg-muted/60 p-3">
                  <p className="text-xl font-semibold tabular-nums">{value}</p>
                  <p className="mt-1 text-xs capitalize text-muted-foreground">
                    {label}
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
                        {item.error ?? "This video could not be imported."}
                      </p>
                    </div>
                  ))}
              </div>
            )}
          </section>
        )}

        {selectedJobId && selectedJob.error && (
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

/**
 * Stable per-creator grouping key: prefer the handle, fall back to author.
 * Namespaced with a reserved prefix so free-text values can never collide with
 * control sentinels like "all".
 */
function ImportSignIn({ returnUrl }: { returnUrl: string }) {
  return (
    <SignInButton forceRedirectUrl={returnUrl} signUpForceRedirectUrl={returnUrl}>
      <Button className="h-10">
        <LogIn aria-hidden />
        Sign in to import
      </Button>
    </SignInButton>
  );
}

function ChromeImport({
  url,
  pending,
  onImport,
}: {
  url: string;
  pending: boolean;
  onImport: () => void;
}) {
  const { user } = useUser();
  const account = user?.primaryEmailAddress?.emailAddress ?? user?.fullName;
  const isVideo = parseYouTubeScope(url)?.kind === "video";

  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-muted/40 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-1">
        <p className="font-medium">
          {isVideo ? "Current YouTube video" : `Up to ${CHANNEL_IMPORT_LIMIT} recent YouTube videos`}
        </p>
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="block break-all text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          {url}
        </a>
        {account && (
          <p className="break-words text-sm text-muted-foreground">Importing into {account}</p>
        )}
      </div>
      <Button type="button" className="shrink-0" onClick={onImport} disabled={pending}>
        {pending && <Loader2 className="motion-safe:animate-spin" aria-hidden />}
        {pending ? "Starting import…" : isVideo ? "Import video" : "Import latest videos"}
      </Button>
    </div>
  );
}

function creatorKey(source: {
  creatorHandle: string | null;
  author: string | null;
}) {
  if (source.creatorHandle !== null) return `creator:${source.creatorHandle}`;
  if (source.author !== null) return `creator:${source.author}`;
  return "unknown";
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
