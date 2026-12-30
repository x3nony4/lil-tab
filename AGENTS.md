## Engineering baseline

This repository is a local-first browser new-tab extension built with WXT, Vue, and TypeScript.

- Read `CONTRIBUTING.md` and the relevant files under `docs/standards/` before changing code, dependencies, workflows, or releases.
- Work on a topic branch. Agents may edit files, run checks, commit, push topic branches, open or update PRs, and fix CI failures.
- Agents must not push directly to `main`, merge PRs, create or delete release tags, publish a GitHub Release, publish to a browser store, or change repository secrets and protection settings.
- Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm test:e2e` before requesting review when the change affects the application or toolchain.
- Never bypass hooks, required checks, or branch protection. CI is the final authority.
- Follow Conventional Commits in `docs/standards/git.md`; user-facing changelog text is written in Chinese.
- Keep the extension local-first and request the minimum browser permissions required by the feature.
- Release versions and `CHANGELOG.md` are managed by Release Please through a human-reviewed release PR.

## Agent skills

### Issue tracker

Issues and specs live in this repository's GitHub Issues. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the five canonical triage labels unchanged. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repository root. See `docs/agents/domain.md`.
