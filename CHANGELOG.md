# Changelog: OTP Widget Builder skill

Newest first. The same releases, in machine-readable form, are in `version.json`. Versions follow semver for the skill: a patch never asks existing projects to change, a minor may, and a major changes how the skill itself is used.

## 2.0.0 (2026-12-01)

Rebuilt as a backend-only skill on the production widget's real API contract; settings are read from getWidgetProcess at runtime.

- The skill now adds only the backend integration (API calls, authentication, runtime settings, captcha, Truecaller, validation, resend rules). It no longer generates or changes UI.
- New tested integration module, templates/msg91-otp-core.js, to copy into a project instead of writing API code.
- Captcha provider, Truecaller, OTP length, channels, resend time and limits are read from getWidgetProcess on every load. A dashboard change takes effect without regenerating the widget.
- The API contract is generated from the production widget code (7 calls). Calls, fields or hosts that production does not use are rejected by the skill's own checks.
- Real Truecaller flow (session, deeplink, status polling, fallback to OTP) replaces any stub.
- Versioning: version.json, CHANGELOG.md, a marker file in generated projects (.msg91/otp-widget.json) and scripts/check-version.mjs.
- SKILL.md moved to the repository root; the old plugin path holds a pointer to it.

Affects widgets generated earlier: yes. Update required for them to keep working: no.

To update an existing project:

1. Widgets generated with 1.x keep working until a dashboard setting changes (captcha provider, Truecaller, OTP length, channels). To make them follow the dashboard, ask your AI assistant, with this skill installed: "bring this project's OTP integration in line with otp-widget-builder 2.0.0".
2. The assistant replaces the project's hand-written API code with templates/msg91-otp-core.js and removes settings that were written into the code. It does not change your UI; it tells you which values your UI must now read from the integration's state.
3. It then writes .msg91/otp-widget.json so later releases can be checked with scripts/check-version.mjs.

## 1.x

Versions 1.0.0 to 1.2.0 were published as a Claude plugin under `plugins/otp-widget-builder/` and generated complete widgets including UI. They have no entry in `version.json`.
