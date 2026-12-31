# Working on Pólen

Rules for everyone who changes this repository, people and coding agents alike.

## What Pólen is

An AI assistant with no vendor lock-in. One interface, one engine. The engine runs on the person's computer (desktop app, or `pnpm local`) or on a server (the web). It talks to models through three kinds of connection:

- **API keys**: Anthropic, OpenAI, Google, OpenRouter, any OpenAI-compatible endpoint.
- **Plans**: the person's own subscription, always through the official CLI (Claude Code, Codex, Gemini CLI). Pólen never reads or reuses a CLI login to call a model API itself. On the desktop the CLI is the one already signed in on the machine. On the web the CLI runs in the person's own cloud computer and the person signs in from the browser.
- **Local models**: Ollama, LM Studio.

`docs/architecture.md` says how it is built. The screens live in the design proposal; `docs/design.md` says how they look.

## This repository is meant to be public

- English everywhere: code, identifiers, file names, commits, PR titles and descriptions, docs, logs. Portuguese lives only in `packages/shared/src/i18n/pt-BR.ts`.
- No real company, person, hostname, internal URL, account id or local path. Examples use fictional people and the fictional company Northwind.
- PR descriptions talk only about the code: what changes, why, security impact, how it was checked.
- Never commit a secret, token, key or `.env`.

## Code

- TypeScript, strict. Zod at every boundary (HTTP bodies, CLI output, files read from disk, model tool input).
- No code comments. Descriptive names instead. The only exception is a tool directive that is strictly needed.
- Every user-facing string goes through the i18n catalog, in English and Portuguese.
- Every screen has its empty, loading and error states.
- Secrets never reach a log, an API response, the model or a tool result.
- Anything that runs a command, writes a file outside the workspace, sends something out or spends money goes through the approval gate in `apps/engine/src/approvals`.
- Every production dependency needs a license on the list in `scripts/check-licenses.mjs`. No GPL, AGPL or paid packages, since Pólen ships them inside the app. CI runs `pnpm licenses:check`.
- When a change adds, moves, renames, hides or removes something the person can use, update Pólen's own guide in the same PR. The `polen-guide` skill (`.claude/skills/polen-guide/SKILL.md`) says how.

## Workflow

- Branch from `main` as `<area>/<short-slug>`. Open a PR. Squash merge.
- CI must be green before merge.
- On a shared machine run only the test files you touched, by path. Typecheck, builds and desktop packaging run in CI.
- Keep PRs small enough to review in one sitting.
