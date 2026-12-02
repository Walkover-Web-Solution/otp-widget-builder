# OTP widget: release notes

Releases of the OTP widget's integration contract, newest first: what changed in the widget's APIs, settings and verification flows, and what it means for integrations generated earlier. The same releases are in `version.json` next to this file. Check a project with `check-version.mjs` from the same folder.

## 2.0.0 (2026-12-01)

Rebuilt as a backend-only skill on the production widget's real API contract; settings are read from getWidgetProcess at runtime.

- The skill now adds only the backend integration (API calls, authentication, runtime settings, captcha, Truecaller, validation, resend rules). It no longer generates or changes UI.
- New tested integration module, templates/msg91-otp-core.js, to copy into a project instead of writing API code.
- Captcha provider, Truecaller, OTP length, channels, resend time and limits are read from getWidgetProcess on every load. A dashboard change takes effect without regenerating the widget.
- The API contract is generated from the production widget code (7 calls). Calls, fields or hosts that production does not use are rejected by the skill's own checks.
- Real Truecaller flow (session, deeplink, status polling, fallback to OTP) replaces any stub.
- Versioning: this version file, release notes and a check script are published with the widget (https://verify.msg91.com/skill/); generated projects record their version in .msg91/otp-widget.json.

Affects widgets generated earlier: yes. Update required for them to keep working: no.

To update an existing project:

1. Widgets generated with 1.x keep working until a dashboard setting changes (captcha provider, Truecaller, OTP length, channels). To make them follow the dashboard, ask your AI assistant, with this skill installed: "bring this project's OTP integration in line with otp-widget-builder 2.0.0".
2. The assistant replaces the project's hand-written API code with templates/msg91-otp-core.js and removes settings that were written into the code. It does not change your UI; it tells you which values your UI must now read from the integration's state.
3. It then writes .msg91/otp-widget.json so later releases can be found with the check script published at https://verify.msg91.com/skill/check-version.mjs.
