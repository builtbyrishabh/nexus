# PostHog ingestion evidence

Local `pnpm dev` against the real PostHog project, signed in as the Clerk test user, 2026-12-06.
Output comes from HogQL queries run through the PostHog MCP. The release is absent locally because
there is no deployed git SHA. Vercel sets it on every deployment.

## Every event type seen during the run

| event | n | environment | lib | distinct_id |
| --- | --- | --- | --- | --- |
| `$exception` | 3 | development | posthog-node / web | see below |
| `$identify` | 1 | development | web | `user_3JPD…` (Clerk ID) |
| `$pageleave` | 3 | development | web | `user_3JPD…` |
| `$pageview` | 7 | development | web | anonymous, then `user_3JPD…` |
| `$web_vitals` | 5 | development | web | anonymous, then `user_3JPD…` |
| `chat_message_submitted` | 1 | development | web | `user_3JPD…` |
| `chat_message_accepted` | 1 | development | posthog-node | `user_3JPD…` |
| `chat_answer_finished` | 1 | development | posthog-node | `user_3JPD…` |
| `answer_copied` | 1 | development | web | `user_3JPD…` |

## One chat turn, joined across browser and server by `turn_id`

| timestamp | event | lib | thread_id | turn_id | outcome | duration_ms | time_to_first_text_ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 15:58:01 | `chat_message_submitted` | web | `c30cf428…` | | | | |
| 15:58:13 | `chat_message_accepted` | posthog-node | `c30cf428…` | `eusTgle4JWJnfAxI` | | | |
| 15:58:31 | `chat_answer_finished` | posthog-node | `c30cf428…` | `eusTgle4JWJnfAxI` | completed | 15240 | 11297 |
| 15:58:40 | `answer_copied` | web | `c30cf428…` | `eusTgle4JWJnfAxI` | | | |

Server event keys, complete: `thread_id, turn_id, outcome, duration_ms, time_to_first_text_ms,
environment` plus SDK metadata (`$lib`, `$lib_version`, `$is_server`, `$geoip_disable`, `$ip`,
`$sent_at`). No prompt or answer text.

## Prompt masking

Opening `/chats?q=What does Hormozi say about pricing?` recorded
`$current_url = http://localhost:3107/chats?q=<masked>` on `$pageview` and `$web_vitals`.

## Web Vitals

| url | LCP ms | FCP ms |
| --- | --- | --- |
| `/chats?q=<masked>` | 8620 | 8620 |
| `/chats?id=b6977ad8…` | | 2908 |
| `/sign-in` | 13188 | 13564 |

Values come from an unoptimized dev server.

## Exceptions, from a temporary page that threw during render (now removed)

| lib | source | route_path | distinct_id | message |
| --- | --- | --- | --- | --- |
| posthog-node | request | `/telemetry-check` | personless (document navigation, no tracing headers) | Telemetry check: deliberate server render error |
| posthog-node | request | `/telemetry-check` | `user_3JPD…` (from `X-POSTHOG-DISTINCT-ID`) | Telemetry check: deliberate server render error |
| web | error boundary | | `user_3JPD…`, with `$session_id` | Telemetry check: deliberate server render error |

## No PII

A regex sweep for `email|name|phone|prompt|answer|text` keys across the person and its events,
excluding SDK browser, OS, and geo fields, returned `[]` for both.

## Identity reset

Calling `Clerk.signOut()` moved the browser from `user_3JPD…` (`identified`) to a fresh anonymous ID
(`anonymous`).
