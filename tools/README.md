# Maintaining this skill

Everything in `tools/` and `.github/` is for maintainers. Users of the skill need none of it.

## What is generated and what is hand-written

| | Generated | Hand-written |
| --- | --- | --- |
| Where | `references/generated/` only | everything else |
| Changed by | `npm run skill:sync` (never by hand) | people, in pull requests |
| Content | the API contract of the production widget: calls, payloads, response fields read, compared values, the `getWidgetProcess` fields | rules, logic, the integration module, scripts |

The source of truth is `Walkover-Web-Solution/OTP-widget-web`, branch `production-js`, folder `core-js/src`. That repository is private and is not changed by anything here.

## Commands

All need Node 22+. None needs `npm install`.

```bash
npm run skill:check
```

Validates structure, links, `version.json` and `CHANGELOG.md`, that hand-written files and the integration module use nothing the contract lacks, and that there is no UI file in the skill. With a source checkout it also checks the generated files are current.

```bash
npm run skill:test
```

Runs the integration module's scenario tests (mocked backend that rejects anything outside the contract), the versioning tests, and the sync tests. The sync tests need a source checkout and are reported as skipped without one.

```bash
npm run skill:sync -- --source ../OTP-widget-web
```

Regenerates `references/generated/`. The source checkout is found from `--source`, then `$OTP_WIDGET_SOURCE`, then `../OTP-widget-web`.

## Releases

A release is an entry in `version.json` (read by the MSG91 panel and by `scripts/check-version.mjs`) and the same entry in `CHANGELOG.md`. It is published when it reaches `main`.

After changing instructions, scripts or the integration module by hand:

```bash
node tools/release.mjs --bump patch --summary "One line." --change "What changed." --affects-existing
```

Flags: `--bump patch|minor|major`, `--change` (repeatable), `--affects-existing` (matters to widgets generated earlier), `--update-required` (they stop working without it), `--step` (repeatable; default steps are used otherwise), `--date`.

Choosing the bump: patch never asks existing projects to change; minor may; major changes how the skill itself is installed or used. Do not release for changes that affect nobody (typos, maintainer tooling).

## Automatic sync (`.github/workflows/sync.yml`)

Runs daily, on demand (Actions → "Sync with widget source" → Run workflow), and on a `repository_dispatch` event of type `source-changed`.

1. Checks out `core-js/src` of the widget source.
2. Regenerates the contract. The contract hash covers only API-relevant facts, so source changes to styling, texts or internals produce no diff and the run ends: no bump, no pull request.
3. If the contract changed, `tools/release.mjs --from-sync` compares old and new contract and drafts a release: additions (a new call, a new optional field, a new settings field) are a minor release that affects existing widgets but is not required; a removed or changed call, a changed required field, header, captcha or Truecaller value is marked `update_required`.
4. Opens (or updates) a pull request from `sync/widget-source` containing only `references/generated/`, `version.json` and `CHANGELOG.md`.
5. A person rewrites the draft summary, confirms the two flags, fixes anything the check reports (for example the integration module does not yet send a new field), and merges. The check refuses a summary that still starts with "DRAFT".

It never pushes to `main` and never edits `SKILL.md`, `references/*.md`, `templates/` or `scripts/`.

### Setup this needs (it does not work without it)

| What | Where | Why |
| --- | --- | --- |
| Secret `SOURCE_REPO_TOKEN` | this repository → Settings → Secrets and variables → Actions | The widget source is private. Use a fine-grained personal access token (or GitHub App token) with **Contents: Read-only** on `Walkover-Web-Solution/OTP-widget-web` only. Without it the workflow fails at its first step with a message saying so |
| "Allow GitHub Actions to create and approve pull requests" | this repository → Settings → Actions → General → Workflow permissions | So the workflow can open the pull request |
| Optional: instant sync | a workflow in `OTP-widget-web` that sends `repository_dispatch` (`source-changed`) to this repository on pushes to `production-js` | Needs a second token, stored in `OTP-widget-web`, with **Contents: Read and write** on this repository. Not set up; the daily schedule covers it |

Limits: detection is as good as the extractor (`tools/sync/extract.mjs`), which pattern-matches this code base. A large refactor of the source makes it fail with a message naming what it could not find; it does not guess. Behaviour changes that do not alter the contract (a bug fix inside a flow) are not detected: release those by hand.
