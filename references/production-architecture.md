# The production widget

Repository `Walkover-Web-Solution/OTP-widget-web`, branch `production-js`, folder `core-js`. Plain JavaScript (ES modules), built by Vite into one IIFE file, `otp-provider.js`. No framework, no tests, no linter in the repository. The repository's `master` branch holds an older Angular version; it is not a reference for anything in this skill.

## Files

| File (under `core-js/src`) | Role |
| --- | --- |
| `main.js` | Defines `window.initSendOTP`, validates options, creates the widget, defines the headless globals |
| `config/config.js` | Base URL from build env, backup URL, endpoint paths |
| `services/OTPService.js` | `fetch` wrapper: headers, error shape, backup host |
| `core/OTPWidget.js` | The flow: load settings, send, verify, resend, one-tap, Truecaller wiring, close |
| `core/UIManager.js` | The dialog: screens, validation messages, resend timer and choices |
| `core/CaptchaManager.js` | hCaptcha, reCAPTCHA Enterprise, reCAPTCHA |
| `core/IntlPhoneManager.js` | Phone input (intl-tel-input, libphonenumber check, IP country lookup) |
| `truecaller/*.js` | Truecaller session, deeplink, status polling, iframe bridge |
| `core/StateManager.js` | Small observable state (loading, widget data, request id) |
| `captcha-handler.js` | A separate standalone script copied to the build output; not part of the widget flow |

Layers: config, then service, then flow, then dialog, with captcha, phone input and Truecaller as helpers of the flow. `templates/msg91-otp-core.js` is the service and flow layers plus captcha and Truecaller, without the dialog.

## The published script and its headless mode (Path A)

Load `otp-provider.js` (URL in `environments.md`) and call `initSendOTP(options)`. Required options and the globals it defines are listed at the end of `generated/api-contract.md`.

| Option | Effect |
| --- | --- |
| `widgetId`, `tokenAuth`, `success` | Required. `success` must be a function |
| `failure` | Receives load errors, API errors and the close object |
| `exposeMethods` | `true`: no dialog; the page builds its own UI and calls the globals |
| `captchaRenderId` | Id of the page element where a visible captcha box is rendered in headless mode |
| `identifier` | Prefilled mobile or email; sent automatically when it fits the widget and Truecaller is not running |
| `hideMethod` | `'mobile'` or `'email'`, when the widget allows both |
| `containerId` | Element to mount the dialog in |
| `useShadowDOM` | `false` renders the dialog without Shadow DOM |
| anything else | Sent to the API as `requestVariables` (unless the widget type is `'1'`) |

Headless globals (only after `initSendOTP` with `exposeMethods: true`):

| Global | Use |
| --- | --- |
| `sendOtp(identifier, success, failure)` | Identifier is sent as given (a leading `+` is kept; the dialog removes it) |
| `verifyOtp(otp, success, failure, requestId)` | Uses the last request id when none is passed |
| `retryOtp(channel, success, failure, requestId)` | `channel` is a retry channel code; needed only when the widget type is `'2'`. Headless mode does not count resends: the server limits them |
| `getWidgetData()` | The settings object, `null` until loading finishes. There is no ready event: poll it briefly after `initSendOTP` |
| `isCaptchaVerified()` | `true` when a captcha token exists |
| `oneTapWhatsappVerification(requestId, success, failure)` | Starts one-tap polling for a request |

Notes for Path A:

- Calling `initSendOTP` again destroys the previous instance and fetches the settings again. Do that when your UI is reopened.
- Only one widget instance can exist on a page.
- `initSendOTP` returns nothing useful when called before `<body>` exists.
- Read OTP length, methods, channels, resend time and Magic Link from `getWidgetData()` using `dynamic-config.md`. Do not hard-code them.

## Production behaviours the integration does not copy

| Behaviour | Why not |
| --- | --- |
| Loads a tracking script (TraceIQ, from a third-party host) on every init and sends the verified mobile or email, page origin, company id and user agent to it | Personal data sent to a third party is the host site's decision. Add it only if the user explicitly asks |
| Looks up the visitor's country through two third-party IP services | Same reason. Use `defaultCountry.iso2` |
| The demo auto-start in `main.js` with sample credentials, the `test...` globals, verbose console logging | Development leftovers |

Everything else in the flow is to be reproduced as it is.

## Documents in the repository that disagree with the code

The code is right. `core-js/README.md` and `core-js/INTEGRATION.md` describe an option set and `retryOtp('mobile' | 'email')` usage that the code does not implement, and claim several instances per page. Use the generated contract, not those files.
