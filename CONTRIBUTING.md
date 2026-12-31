# Contributing to sequeless-mcp

## Setup

You need Node.js and `make`. The file `.nvmrc` names the Node.js version. `package.json` accepts
Node.js 22 or later, but the development tools need 22.12 or later. No registry token is needed,
because the npm registry is public.

```bash
make verify    # confirm a green baseline
```

`make verify` runs `npm ci` only when `node_modules` is missing. After a change of the lockfile,
run `npm ci` yourself.

There are no local git hooks. Conventional Commits are checked in CI, not on commit.

## Workflow

1. **Branch** off `main`.
2. **Write the test first.** Commit it and see it fail. Then commit the code that passes it.
3. **Format** with `make fmt`.
4. **Verify** with `make verify`.
5. **Commit** using Conventional Commits.
6. **Open a PR** following the template.
7. **Merge by rebase.** Every commit stays on `main`. release-please reads each one.

## Tests

A test name is a sentence that states a behaviour. Contract tests live in `test/contracts`.
They check what a caller can rely on. Unit tests sit beside their source as `*.test.ts`.
`test/` also holds fixtures and shared helpers.

## Conventional Commits

`feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
Use `feat!:` or a `BREAKING CHANGE:` footer for majors. CI checks every commit of a PR and the PR
title. release-please derives versions and changelogs from the commits. Never hand-edit a
`CHANGELOG.md` or the `version` in `package.json`.

## Recording a decision

This repository has no ADR folder. Record a decision in `docs/architecture.md`.

## Quality gates

`make verify` runs Prettier, ESLint, the type check, dependency-cruiser, the tests, the build,
publint and a check of the files in the package. CodeQL and the PR title check run in CI only.

## Coverage

Vitest records coverage with the v8 provider and writes `coverage/lcov.info`. No threshold is set.
`make verify` does not fail on coverage.
