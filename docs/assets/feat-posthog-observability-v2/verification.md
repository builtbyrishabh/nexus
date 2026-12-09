# PostHog observability verification

- Base: `origin/main` at `272045d`.
- Exact added dependencies: `posthog-js@1.458.0`, `posthog-node@5.57.1`. The lockfile dedupes the node SDK with Mastra. No `@vercel/functions` dependency.
- Verified both `captureImmediate` and `captureExceptionImmediate` in the published v5.57.1 declarations. The node SDK's public filter option is `before_send`.
- Browser uses PostHog's [documented selective no-external imports](https://posthog.com/docs/libraries/js): bundled exception autocapture and Web Vitals, no experimental extension API and no remote scripts. The SDK loads conditionally in a separate chunk.

## Checks

- `pnpm typecheck`: passed.
- `pnpm test`: 275 passed, 1 existing skipped test (45 passing test files, 1 skipped).
- `pnpm build`: passed. Existing Mastra dynamic-dependency and PostgreSQL SSL-mode warnings remain; no PostHog optional-email dependency warning.
- `/chats` First Load JS: **254 kB before → 257 kB after** (+3 kB, approximately 1.2%). Route size: 39.9 kB → 40 kB. Middleware: 91.6 kB → 91.8 kB. Both measurements used production `pnpm build`; `.next` was removed between builds and after verification.
- Focused tests cover recursive URL scrubbing (nested Web Vitals, `$set`, `$set_once`, credentials, query/hash), exception message/value/context exclusion, a real node SDK exception through an intercepted transport, event-property allowlisting, each chat terminal outcome exactly once, native abort propagation, import completion despite SDK failure, no-key/no-throw server helpers, identity reset order, and awaited `onRequestError` delivery.

## Live dev smoke test

Used the configured Clerk development test user at `http://localhost:3197`, with no PostHog key. Local credentials were copied only into ignored `.env.local`.

- Signed in through Clerk's normal password and reserved test-email verification flow.
- Submitted one real catalog question. The initial attempt exposed the missing local Gateway credential; after copying the existing main-checkout credential, Retry completed in about 18 seconds with a cited answer.
- Copy answer showed **Copied**; an inline citation opened the existing source detail dialog.
- Chrome's console had no errors during the successful chat/copy/citation run. Resource Timing showed **0** PostHog requests. An initial hydration-attribute mismatch was logged during sign-in in the extension-enabled Chrome profile; this was not independently reproduced on main.
- A temporary throwing server page rendered the shared recovery screen in [dark](error-boundary-dark.png) and [light](error-boundary-light.png) themes. **Go to chats** returned to the working app. The temporary route was deleted and the original system theme restored.
- T3 preview snapshot/typing automation timed out; native Chrome through CUA was used to complete the smoke test and screenshots. Both opened test tabs were closed.

## Effective dev CSP

Checked the response header with telemetry off, and again with a fake key, `NEXT_PUBLIC_POSTHOG_HOST=https://telemetry.example.test`, and `VERCEL_ENV=preview`. No browser visited the fake-key server.

`Content-Security-Policy-Report-Only` remained present. `connect-src` included `'self'`, Clerk defaults and its instance host, `https://vercel.live`, `wss://ws-us3.pusher.com`, and `https://telemetry.example.test`. Both `report-to` and `report-uri` were absent. No PostHog script/worker allowance is needed for these bundled extensions with replay and remote loading disabled.

## Remaining deployment verification

No real PostHog project key was available: live ingestion, Vercel delivery, and deployment-provided environment/release tags remain unverified. No paid import was run; import delivery/failure isolation is covered locally. Next 15.5 may not await page-render error hooks on Vercel; the client boundary also reports those errors, as documented in ARCHITECTURE.md. Source maps and LLM tracing remain out of scope.

## Changed files

| File | Purpose |
| --- | --- |
| `.env.example` | Document optional PostHog configuration and Vercel tags. |
| `package.json` | Pin the two PostHog SDKs. |
| `pnpm-lock.yaml` | Resolve and dedupe the pinned SDKs with pnpm. |
| `src/env.js` | Validate and expose optional telemetry configuration. |
| `src/lib/telemetry/events.ts` | Define the six events and allowed properties in Zod. |
| `src/lib/telemetry/events.test.ts` | Verify unknown keys and invalid events are rejected or stripped. |
| `src/lib/telemetry/privacy.ts` | Share recursive URL scrubbing and exception allowlisting. |
| `src/lib/telemetry/privacy.test.ts` | Verify privacy with sentinel data and the real node SDK transport. |
| `src/lib/telemetry/browser.ts` | Initialize the documented bundled browser SDK and privacy hook. |
| `src/lib/telemetry/client.ts` | Load telemetry conditionally and isolate browser capture failures. |
| `src/server/telemetry.ts` | Send bounded, immediate, best-effort server captures. |
| `src/server/telemetry.test.ts` | Verify disabled telemetry and SDK failure isolation. |
| `src/instrumentation-client.ts` | Start conditional browser initialization outside the application bundle. |
| `src/instrumentation.ts` | Await personless server error capture in the node runtime. |
| `src/instrumentation.test.ts` | Prove the request-error hook awaits delivery. |
| `src/app/_components/analytics-identity.tsx` | Synchronize Clerk identity and reset on account changes. |
| `src/app/_components/analytics-identity.test.ts` | Verify Clerk loading and identify/reset ordering. |
| `src/app/_components/error-recovery.tsx` | Share the shadcn recovery screen and client error reporting. |
| `src/app/error.tsx` | Recover from route rendering errors. |
| `src/app/global-error.tsx` | Recover from root-layout errors with a complete HTML document. |
| `src/app/layout.tsx` | Mount identity synchronization under Clerk. |
| `src/middleware.ts` | Remove CSP reporting and merge ingestion/preview connection sources. |
| `src/app/api/chat/answer-telemetry.ts` | Track native Mastra terminal outcomes and first-text timing once. |
| `src/app/api/chat/answer-telemetry.test.ts` | Verify outcome races and abort classification. |
| `src/app/api/chat/route.ts` | Report accepted turns and attach native lifecycle callbacks. |
| `src/app/api/chat/route.test.ts` | Preserve delegation behavior and prove abort propagation. |
| `src/app/api/trpc/[trpc]/route.ts` | Schedule only server-error captures with the context's user ID. |
| `src/app/_components/chat-conversation.tsx` | Report successful clipboard writes. |
| `src/app/_components/answer.tsx` | Report citations from the existing inline/footer opening handlers. |
| `src/server/imports/channel-import.ts` | Report Workflow acceptance with the owning user and run ID. |
| `src/server/imports/channel-import.test.ts` | Adapt launch tests to user identity and the Next lifecycle. |
| `src/server/imports/channel-import-list.test.ts` | Mock the server-only boundary in existing unit tests. |
| `src/workflows/channel-import.ts` | Await terminal reporting after committed status updates. |
| `src/workflows/channel-import.test.ts` | Mock the server-only boundary in existing workflow tests. |
| `src/workflows/channel-import-telemetry.test.ts` | Prove reporting failure cannot alter a committed import result. |
| `docs/ARCHITECTURE.md` | Describe telemetry, privacy rules and the accepted page-render delivery gap. |
| `docs/assets/feat-posthog-observability-v2/error-boundary-dark.png` | Record the dark recovery screen. |
| `docs/assets/feat-posthog-observability-v2/error-boundary-light.png` | Record the light recovery screen. |
| `docs/assets/feat-posthog-observability-v2/verification.md` | Record validation evidence, limitations and changed-file purposes. |
