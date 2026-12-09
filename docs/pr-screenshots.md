# PR screenshots

`.github/workflows/pr-screenshots.yml` adds screenshots of a pull request's UI change to its description. It is adapted from [Rakazo](https://github.com/elie222/rakazo)'s `pr-screenshots.yml` (Apache-2.0).

1. Vercel finishes a preview of the pull request. To save build costs, a branch gets one preview, on its first push: `ignoreCommand` in `vercel.json` skips preview builds once the branch already has a successful deployment. Production (`main`) builds on every push.
2. The workflow skips it when no file under `src/app`, `src/components`, `src/styles` or `public` changed.
3. A Codex agent reads the diff, signs in to the preview as the test user and takes one to three screenshots of the change. It runs on a ChatGPT subscription login, not an API key.
4. A trusted job checks the images, commits them to the `pr-screenshots` branch and writes a Screenshots section into the pull request description.

To run it again for a pull request: `gh workflow run pr-screenshots.yml -f pr=<number>`. It needs a finished preview of the pull request's current head commit, so it only works while the branch has no newer commits than its preview.

## Setup

Previews need the Clerk development keys. In Vercel, add `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` from the development instance to the Preview environment. Without them, every preview page returns a 500.

Repository secrets:

| Secret | Value |
|---|---|
| `CODEX_SUBSCRIPTION_AUTH` | A Codex login made for CI only (see below) |
| `CODEX_AUTH_PAT` | A fine-grained token for this repository with **Secrets: read and write**. Codex logins rotate on refresh, so the workflow saves the new one. |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | Vercel → Project → Settings → Deployment Protection → Protection Bypass for Automation |
| `PREVIEW_LOGIN_EMAIL`, `PREVIEW_LOGIN_PASSWORD` | The Clerk test user (`E2E_CLERK_EMAIL` and `E2E_CLERK_PASSWORD` in `.env.local`) |

Optional repository variable: `PR_SCREENSHOT_MODEL` picks the Codex model.

Make the Codex login in its own folder. A refresh in CI rotates the login, and a shared one would sign out your own Codex:

```sh
export CODEX_HOME="$(mktemp -d)"
codex login
gh secret set CODEX_SUBSCRIPTION_AUTH < "$CODEX_HOME/auth.json"
rm -rf "$CODEX_HOME"
```

Do the same again if a run fails with "reseed the repository secret".

## What the agent can reach

The agent never holds a credential:
- A local proxy holds the Codex login.
- The browser runs as another user. That user holds the preview's access cookie and the test user's sign-in, which the agent types by name (`PREVIEW_EMAIL`, `PREVIEW_PASSWORD`) and never sees.
- Its shell is read-only and offline.
- Only PNG files and plain-text captions it returns reach the pull request.
