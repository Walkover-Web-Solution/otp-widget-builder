---
name: otp-widget-builder
description: Adds the backend side of an MSG91 OTP verification widget to a project (API calls, authentication, live dashboard settings, captcha, Truecaller, validation, resend rules) so the user's own UI can use it. Backend integration only, no UI. Use when asked to build, wire up, fix or extend the logic of an MSG91 OTP widget.
---

# OTP Widget Builder

This skill gives a project the complete, production-aligned **backend integration** of MSG91's OTP widget: the API calls, authentication, runtime configuration, captcha and Truecaller logic, validation and business rules. The user designs and builds the widget's UI themselves; this skill does not.

The source of truth is the production widget: repository `Walkover-Web-Solution/OTP-widget-web`, branch `production-js`, folder `core-js/src`. This skill describes only what that code does.

Two things went wrong with widgets built by earlier versions of this skill, and the skill is organised to prevent them:

1. **Settings were frozen at generation time.** A widget built while hCaptcha was on kept using hCaptcha after the dashboard switched to Google reCAPTCHA; a widget built while Truecaller was off never ran Truecaller after it was turned on.
2. **APIs were invented.** When a contract was unclear, an endpoint, field or "fallback" was made up, and it failed against the real backend.

## Rules that are never broken

1. **Backend only.** Do not write, generate or modify UI: no markup, layouts, styling, components or design, and no demo page. Do not ask about design and do not prescribe one. Deliver the integration layer and tell the user what it exposes (`references/ui-contract.md`). If the user asks this skill for UI work, say it is outside the skill, that their UI only needs to follow the UI contract, and continue with the backend part. If the project already has UI, leave it as it is and change only the logic it calls.
2. **The dashboard decides, at runtime.** The integration calls `widget/getWidgetProcess` every time the widget loads and takes every setting from that response. Do not read the response while generating code and then write its values into the code. The only values fixed at generation time are the widget id, its `tokenAuth`, and the environment (production or test). See `references/dynamic-config.md`.
3. **Build for every setting, not for today's setting.** The integration contains the code paths for all three captcha providers, for Truecaller, for every OTP length, method and resend channel, even if the dashboard has them off right now.
4. **No invented API.** Use only endpoints, query parameters, headers, body fields and response fields listed in `references/generated/api-contract.md`. Before writing any API call, find it there. If something you need is not there, or the contract is unclear, stop and tell the user what is missing. Do not substitute a guess, a similar-looking endpoint, or an API from another product. See `references/api-rules.md`.
5. **No mock in production code, no fake success.** A mock may exist only in tests. Never fall back to a mock, a hard-coded response or a different API when a call fails. The only fallback is the one production has (the backup host, exactly as the contract describes it).
6. **Never hide a failure.** Every API error is exposed to the UI as state and reaches the host's failure callback. "Verified" is reported only when the verify call, the Truecaller status call, the one-tap status call or the send call's `invisibleVerified` path returned success as described in `references/otp-flow.md`.
7. **No fake Truecaller.** When it is enabled the real flow runs on load; when it is disabled nothing Truecaller-related runs. See `references/truecaller.md`.
8. **Ask before major decisions** (language or framework of the integration layer, replacing existing logic), and report only checks you actually ran, labelled mocked or real.

## Step 0: check versions before anything else

The OTP widget's own deployment publishes its version information next to the widget script. Those URLs are the source of truth, not this copy of the skill:

| What | URL |
| --- | --- |
| Version metadata | `https://verify.msg91.com/skill/version.json` |
| Release notes | `https://verify.msg91.com/skill/CHANGELOG.md` |
| Version check script | `https://verify.msg91.com/skill/check-version.mjs` |
| API contract | `https://verify.msg91.com/skill/contract.json` |

An installed copy of this skill does not refresh itself, a generated widget does not update itself, and nothing notifies a user about a release. So every run starts with these checks. They need network access; if it is missing, say so and continue with what is bundled.

**a. The project.** If the project has `.msg91/otp-widget.json`, it was generated with this skill. Run:

```bash
node <this skill's folder>/scripts/check-version.mjs --project <project folder>
```

(`scripts/check-version.sh` is a shell wrapper for it. The same script can be downloaded from the URL above.) It makes one GET request for the version file and sends nothing about the project. For a widget on another environment add `--url <folder of that environment's otp-provider.js>/skill/version.json`.

Exit code 0 means up to date, 10 a newer release exists, 20 a release must be applied for the widget to keep working, 2 the check could not run. Before doing anything else, tell the user the result in plain words: which version the project has, which is the latest, what changed, whether it affects their widget and whether it is required. For the detail, read the release notes at the URL above and explain the changes and the migration steps. Then follow "Updating an existing project" below if they want it. Never say "up to date" when the check could not run.

**b. The API contract.** Fetch `https://verify.msg91.com/skill/contract.json` (web-fetch tool or `curl -fsSL <url>`) and compare its `source.sourceHash` with the bundled `references/generated/contract.json`.

- Same hash: use the bundled files.
- Different hash: the fetched contract is the current one. Use it for every API detail, and tell the user this copy of the skill is older than what the widget publishes and how to update it (README, "Update").
- Fetch failed: use the bundled contract and tell the user, in your first reply, that a newer contract could not be checked, with the bundled `sourceHash`.

The version this copy of the skill was built for is in the bundled `version.json`. Do not use any other document as the API contract.

## Reference files

| File | Read when |
| --- | --- |
| `references/generated/api-contract.md` | Before writing or reviewing any API call (generated from production code) |
| `references/generated/widget-process-fields.md` | The exact list of `getWidgetProcess` fields production reads (generated) |
| `references/dynamic-config.md` | Always. What each settings field means for the logic |
| `references/api-rules.md` | Always. How to verify an API, what to do when a contract is missing, how the contract is refreshed |
| `references/ui-contract.md` | Always. What the integration layer exposes to the user's UI; the hand-over document |
| `references/otp-flow.md` | Send, verify, resend, timer, errors, magic link, one-tap, close |
| `references/captcha.md` | Any captcha logic; the provider-switch requirement |
| `references/truecaller.md` | Any Truecaller logic |
| `references/environments.md` | Hosts and captcha site keys per environment; finding a widget's environment |
| `references/production-architecture.md` | How the production widget is built; the published script and its headless mode |
| `references/testing.md` | Testing the integration and the final report |
| `templates/msg91-otp-core.js` | The whole integration layer, tested, ready to copy. Start from this instead of writing API code |
| `scripts/check-version.mjs`, `scripts/write-marker.mjs` | Run them; do not re-implement them |
| `version.json`, `CHANGELOG.md` | Copies of what the widget publishes: the version this copy was built for and what each release changed |

## Workflow

### 1. Understand the request

- Where will the integration run (script on any site, React/Vue/Angular app, WebView) and in which language? Is there existing OTP logic to replace or fix?
- Ask for the **widget id** and the widget's **tokenAuth** (the widget-scoped token from the MSG91 dashboard, made for browser use; never the account authkey). Do not ask for API URLs, captcha keys or a `.env`: they are in `references/environments.md`.
- Find the widget's environment with one `getWidgetProcess` call (`references/environments.md`). Use that response to understand the widget and to test with, not as values to write into code.
- Do not ask about design, and do not ask for the OTP length, channels, resend time, captcha type or whether Truecaller is on. Those are dashboard settings and the integration reads them itself.

### 2. Choose the integration

| Path | Use when | What you add to the project |
| --- | --- | --- |
| A. Production script, headless | A `<script>` tag can be loaded | The script loader and a thin wrapper around `initSendOTP({ exposeMethods: true, ... })` and the globals it defines (`references/production-architecture.md`). Captcha, Truecaller and every API call are production's own code, so they can never drift |
| B. Core module | The project needs a self-contained bundle or package, or its UI needs states the script does not expose (Truecaller progress, resend countdown, captcha status) | `templates/msg91-otp-core.js`, copied unchanged |

Recommend A when it fits. Either way, do not write a new API client: Path A has none and Path B's is the core module. If the project needs the core in another form (TypeScript, a hook, a store, a service class), wrap it or port it line by line and keep the same requests and state; then run the checks in `references/testing.md` against the port. A wrapper holds logic and state only, never markup or styles.

### 3. Plan and get approval

Show: the path chosen and why, the files you will add or change (logic only), dependencies, tests. Wait for approval.

### 4. Build the integration

1. Add the integration layer (Path A wrapper or the core module) and its configuration: widget id, `tokenAuth`, environment, the host's success and failure callbacks.
2. Make sure settings are loaded on every open or mount (`load()` in the core, a fresh `initSendOTP` in Path A), so a dashboard change takes effect without a new build.
3. Do not edit UI files. If the project already has UI, write in the hand-over which integration method each of its actions must call and which state each of its displayed values must read; the user makes those changes.
4. Leave no setting as a literal in the project's logic (`references/testing.md`, check N2).

### 5. Verify

Follow `references/testing.md`. The switch scenarios (hCaptcha to reCAPTCHA, Truecaller off to on, OTP length change) and the check that the project calls nothing outside the contract are mandatory. Test at the integration level; UI tests belong to the user. Never solve or bypass a captcha yourself; ask the user to complete it when a real send is needed.

### 6. Record the version

Write the marker file so later sessions can tell what this project was generated with:

```bash
node <this skill's folder>/scripts/write-marker.mjs --project <project folder> --integration <path of each integration file you added>
```

It creates `.msg91/otp-widget.json`: skill name, widget type, version, date, contract hash, the version and release-notes URLs, and a checksum of each integration file. It holds no widget id, token or other credential. Tell the user to commit it.

### 7. Hand over

Give the user:

- what was added and where, and which path;
- the UI contract for their project, taken from `references/ui-contract.md`: the methods their UI calls, the state it reads, the one element it must provide (the captcha container), and the rules it must respect;
- the skill version and contract `sourceHash` used, whether the contract was the live or the bundled one, and that `.msg91/otp-widget.json` records them;
- how to check for updates later: download and run `https://verify.msg91.com/skill/check-version.mjs` in the project (the command is in the marker file). Nothing does it automatically unless they schedule it;
- each test with its result, labelled **mocked** or **real API**, and what could not be run and why;
- anything in the request that production does not support (say so plainly instead of building an approximation).

## Updating an existing project

When Step 0a reports a newer release and the user wants it:

1. Read the releases it lists and the release notes (`releaseNotesUrl` in the marker). Explain them to the user, including any migration steps for a breaking change. Apply only what they describe.
2. Change only the integration layer: the files listed under `integration` in the marker (normally the copy of `msg91-otp-core.js`). Never edit the user's UI, styles or their own wrapper code as part of an update.
3. If check-version says an integration file was **modified** in the project, do not overwrite it. Show the user the difference between their file and the new one, and merge with their agreement.
4. If a release needs something from the UI (a new state value to read, a new method to call), do not change the UI: add it to the hand-over as a change the user makes.
5. Run the project's integration tests, then run `scripts/write-marker.mjs` again to record the new version.

A project generated with 1.x has no marker. Treat "bring it in line with this skill" as a normal run of the workflow on existing code, and write the marker at the end.

## Environment notes

- **Claude Code and other agents with a shell**: run the scripts, fetch the contract with `curl`, run the tests.
- **Claude.ai / Claude Desktop sandbox**: the checks in Step 0 may be blocked; say so and use the bundled files. Run what the sandbox allows and list what was not run.
- **Other AI assistants** (Cursor, Copilot, Codex, Gemini): the skill is plain Markdown. Open this file and the references it names; Step 0 works with any HTTP tool.
