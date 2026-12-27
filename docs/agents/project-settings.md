# Project settings

## Read before implementing

- Workplace: branch from the latest main of verf1x/herdr-kit. Use separate worktrees for concurrent tasks.

## Read by deliver

- Delivery route: pr. Push to verf1x/herdr-kit and explicitly target its main branch.
- Delivery checks: run the applicable checks from [Testing](../testing.md) and check the task diff with git diff --check.
- Required CI: Test on Windows and Linux, plus Mobile when triggered. Check the latest PR head.
- After a merge: stop processes started for this task and remove its clean temporary worktree and merged task branch. Preserve other sessions and uncommitted files.
- Owner gate: owner. The owner merges the PR. Install and release only after merge under the project rules.

## Read at the verify step

- Verification: cover changed user-visible behaviour and key task scenarios.
- Verifier: use an independent reviewer for those scenarios.
- Verification report: keep local evidence outside the tracked tree.

## Read by pr

- Evidence: summarize checks and outcomes in Russian. Keep private paths, conversations and screenshots out of public reports.

## Read when choosing tests

- Testing strategy: [Testing](../testing.md).

## Read by every skill

Follow [AGENTS.md](../../AGENTS.md) for language, code boundaries, work on the bench, installation and release rules. Ask before changing recorded decisions, adding external services or changing repository settings.
