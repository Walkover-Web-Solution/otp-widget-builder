# Maintaining this skill

Everything in `tools/` and `.github/` is for maintainers. Users of the skill need none of it.

## Who owns what

| Owned by the widget source (`OTP-widget-web`, `core-js/public/skill/`) | Owned by this repository |
| --- | --- |
| `version.json`: the canonical version metadata | `SKILL.md`, `references/*.md`: instructions and logic |
| `CHANGELOG.md`: release notes | `templates/msg91-otp-core.js`: the integration module |
| `contract.json`: the API contract generated from the code | `scripts/write-marker.mjs`, `scripts/check-version.sh` |
| `check-version.mjs`: the version check script | `tools/`, workflows |

The left column is published by the widget's deployment (production: `https://verify.msg91.com/skill/`). This repository holds copies: `version.json`, `CHANGELOG.md`, `references/generated/contract.json`, `scripts/check-version.mjs`, plus `references/generated/*.md`, which are rendered from the contract. **Never edit those files here.** Releases are cut in the widget source (`docs/widget-version.md` there).

## Commands

All need Node 22+. None needs `npm install`.

```bash
npm run skill:sync -- --source ../OTP-widget-web
```

Copies the published files from a checkout of the widget source and renders the readable references. The checkout is found from `--source`, then `$OTP_WIDGET_SOURCE`, then `../OTP-widget-web`.

```bash
npm run skill:check
```

Validates structure, links, the shape of `version.json`, that hand-written files and the integration module use nothing the contract lacks, and that there is no UI file in the skill. With a source checkout it also checks the copies are current.

```bash
npm run skill:test
```

Runs the integration module's scenario tests (a mocked backend that rejects anything outside the contract) and the tests of the scripts and the sync.

## When the widget publishes a new version

1. The sync workflow (or `npm run skill:sync`) brings the copies in.
2. `npm run skill:test` and `npm run skill:check` then show whether the hand-written side still fits: the integration module must implement every call with exactly the contract's fields, and `references/dynamic-config.md` must describe exactly the settings fields production reads.
3. Fix what they report in the same pull request. If the instructions or the module change in a way users should know about beyond what the widget's release says, ask for a release entry in the widget source.

## Automatic sync (`.github/workflows/sync.yml`)

Runs daily, on demand, and on a `repository_dispatch` event of type `source-changed`. It checks out `core-js/public/skill` of the widget source, runs the pull, and when anything changed opens (or updates) a pull request from `sync/widget-source` containing only the copies and the rendered references. It then runs validation and tests and reports failures as warnings on the run, so a module that no longer matches the contract is visible. It never pushes to `main` and never edits hand-written files.

### Setup this needs (it does not work without it)

| What | Where | Why |
| --- | --- | --- |
| Secret `SOURCE_REPO_TOKEN` | this repository → Settings → Secrets and variables → Actions | The widget source is private. Use a fine-grained personal access token (or GitHub App token) with **Contents: Read-only** on `Walkover-Web-Solution/OTP-widget-web` only. Without it the workflow fails at its first step with a message saying so |
| "Allow GitHub Actions to create and approve pull requests" | this repository → Settings → Actions → General → Workflow permissions | So the workflow can open the pull request |
| Optional: instant sync | a workflow in `OTP-widget-web` that sends `repository_dispatch` (`source-changed`) to this repository | Needs a second token, stored in `OTP-widget-web`, with **Contents: Read and write** on this repository. Not set up; the daily schedule covers it |
