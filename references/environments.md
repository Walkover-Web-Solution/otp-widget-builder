# Environments

A widget id and its `tokenAuth` exist in exactly one MSG91 environment. The environment is the one thing, besides the widget id and token, that is fixed when a widget is generated. Everything else comes from `getWidgetProcess` at runtime.

The values below are not in the repository: the production build receives them as build-time environment variables (names under Transport in `generated/api-contract.md`). They are all public values (hosts and captcha site keys), safe in browser code. They are hand-maintained here; the sync script cannot regenerate them.

| Value | Production | Test |
| --- | --- | --- |
| API base URL | `https://control.msg91.com/api/v5` | `https://test.msg91.com/api/v5` |
| hCaptcha site key (captcha type 1) | `3866024a-1680-4e12-b4e0-ff3625c661d0` | `05b5722e-9b2d-4c53-82bc-5b2609dddd0c` |
| reCAPTCHA site key (captcha type 3) | `6LclMHEnAAAAAO3evidQfC39Uz7_tLFpKni0pDuT` | `6Lf5J3EnAAAAAHhdnO-nhjN9U4mZxRtObpmVZLZ1` |
| reCAPTCHA Enterprise site key (captcha type 2) | from `widgetMeta.captcha_site_key` in the response | from the response |
| Published script | `https://verify.msg91.com/otp-provider.js` | not published at a public URL known to this skill |

How these were checked:

- **Production column**: read from the published production script on 30 November 2026. Its API host, backup host, endpoint paths and both site keys match this table and the contract.
- **Test column**: the API host is the code's own default. The two test site keys were supplied by the repository owner; they are not in the repository and no public test build was available to confirm them. If a test widget answers "Invalid Captcha Token." with a token made from these keys, ask MSG91 for the current test keys.
- The backup host is in the contract (it is hard-coded in the source, the same for every build).

Checked in a browser on 30 November 2026: the test hCaptcha key renders a working box on `localhost`. The test reCAPTCHA key (type 3) renders "ERROR for site owner: Invalid key type", because it is not a checkbox key; captcha type 3 therefore cannot be completed on the test environment until MSG91 supplies a checkbox key. Report this to the user if their test widget uses type 3; do not work around it.

The reCAPTCHA key for type 3 is read by production from a variable whose name says "V3", but production renders it as a visible checkbox. Use it as the table says.

These values are already in `MSG91_ENVIRONMENTS` in `templates/msg91-otp-core.js`. Pass `environment: 'production'` or `environment: 'test'`. Do not ask the user for them and do not create a `.env` for them.

## Finding a widget's environment

Call `getWidgetProcess` (request in the contract) on the production base URL with the user's widget id and `tokenAuth`:

- settings come back (`data` with `widgetType`, `processType`, `otpLength`, ...): production.
- `{"message":"AuthenticationFailure","type":"error","code":"401"}` (returned with HTTP 200): the widget is not in this environment. Try the test base URL.
- the same answer from both: the widget id or token is wrong. Ask the user; do not guess.

This call only reads settings. It sends no OTP.

## Credentials

- `tokenAuth` is a widget-scoped token meant to be sent from the browser. It is still the user's credential: do not commit it to a public repository on their behalf, do not print it in reports, and keep it out of URLs.
- The MSG91 account **authkey** must never be in browser code. If the user offers one, stop and explain.
- The repository's demo page contains a sample widget id and token. Do not copy them into anything you generate.
