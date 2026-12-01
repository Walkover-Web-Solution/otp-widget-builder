# Dynamic configuration: `getWidgetProcess`

The production widget asks MSG91 for the widget's settings every time it starts and builds itself from the answer. The integration this skill adds must do the same. This file maps each field production reads to what the integration logic must do with it.

Request and transport: `generated/api-contract.md`. The exact field list: `generated/widget-process-fields.md`. The table below must cover exactly that list; `npm run skill:check` in the skill repository fails if it does not.

## How production uses the response

- Called once per `initSendOTP`, before anything is shown. Every `initSendOTP` destroys the previous instance and fetches again. Nothing is stored between page loads.
- A response whose `type` is `'error'` (for example a widget id used on the wrong environment) is a failure: the failure callback gets the response and the dialog shows "Failed to load widget. Please try again." No default configuration is used in its place.
- The settings object is `response.data`, or the response itself when it has no `data`.

## Field map

<!-- field-map:start -->
| Field | Values | What the integration does |
| --- | --- | --- |
| `captchaValidations` | truthy / falsy | Captcha runs only when this is truthy and `widgetMeta` exists. Falsy: load no captcha script and send no `token` |
| `widgetMeta.captcha_type` | `1`, `2`, `3` | Which provider to load: `1` hCaptcha, `2` Google reCAPTCHA Enterprise (invisible), `3` Google reCAPTCHA (visible box). Missing: no captcha. Details and the switch requirement: `captcha.md` |
| `widgetMeta.captcha_site_key` | string | The site key for type `2`. For types `1` and `3` it is used only when the environment has no key of its own (`environments.md`) |
| `widgetMeta.siteKey` | string | Read as a second name for `captcha_site_key`, in the same places |
| `truecaller` | `1` or anything else | `Number(value) === 1` enables Truecaller. On an eligible device the real flow starts on load; otherwise nothing Truecaller-related runs. `truecaller.md` |
| `otpLength` | number | Exact number of digits of the code. Exposed to the UI as a setting; a code of another length is never valid. Default 4 |
| `verificationType` | `'1'`, `'2'` | `'2'` is Magic Link: after a send there is no code to enter and no verify call, and closing after a send reports `magicLinkSent: true` |
| `processType.value` | `'1'`, `'2'`, `'3'` | Which identifier the user may enter: `'1'` mobile and email, `'2'` mobile only, `'3'` email only. Default `'1'`. Also decides whether a prefilled identifier is sent automatically |
| `widgetType.value` | `'1'`, `'2'` | `'1'`: there is a single resend choice, which sends `retryChannel: null`, and `requestVariables` are not sent. Any other value: resend offers the channels from `processes[]`, and extra init options are sent as `requestVariables` |
| `retryTime` | seconds | Seconds before a resend is allowed, after a send and after each resend. Default 25 |
| `retryCount` | number | How many resends are allowed. After that many, no resend is offered. Default 2 (`0` is respected) |
| `processes[].processVia.value` | `'5'` = retry | Only processes with value `'5'` are resend choices |
| `processes[].channel.value` | `'11'`, `'12'`, `'4'`, `'3'` | The code sent as `retryChannel`: `'11'` SMS, `'12'` WhatsApp, `'4'` call, `'3'` email. Choices with the same value are offered once |
| `processes[].channel.name` | text | `EMAIL` choices are offered only when the identifier is an email; all others only when it is a mobile number. Also the choice's name when the value is not one of the four known codes (`VOICE` becomes `CALL`) |
| `oneTapVerification` | truthy / falsy | Truthy: after a send, poll the one-tap status call until it is verified, expired or fails (`otp-flow.md`) |
| `iFrame` | truthy / falsy | Falsy while the page is inside an iframe: the widget must not be shown (exposed as `uiAllowed: false`). Captcha and the methods keep working |
| `defaultCountry.iso2` | country code | Default country for a phone number. Exposed as a setting. Default `in` |
| `companyId` | number | Sent only to the TraceIQ tracking script after a successful verify. The integration does not load that script (`production-architecture.md`), so they do not use this field |
<!-- field-map:end -->

Fields the API also returns but production never reads (seen in a real test-environment response): `invisible`, `expiryTime`, `autoRetry`, `mobileIntegration`, `globalDefaultChannel`, `countriesDefaultChannel`, `chkUser`, `status`, `name`, `widgetPrimaryId`, `lastUpdatedAt`, `createdAt`, and inside `processes[]`: `processId`, `templateId`, `templateVariables`, `countryCode`, `otpVariable`, `use_default`. Their meaning to the backend is not defined by the client code. Do not build behaviour on them: no expiry countdown from `expiryTime`, no automatic resend from `autoRetry`. If the user asks for something that needs one, say that production does not implement it and that the meaning has to be confirmed with MSG91.

## Rules for generated code

1. Call `getWidgetProcess` on every load of the widget (page load, dialog open, component mount). Do not cache it in `localStorage`, a cookie, a build-time constant, a server-rendered prop that outlives the request, or a module-level variable that survives re-opening.
2. No literal for a setting anywhere in the project's logic. A fixed code length, a fixed list of resend channels, one captcha provider imported as the only captcha, a fixed wait before resend: each of these is the bug this skill exists to prevent. Read the value from the settings.
3. The response you fetched while developing is a test fixture and an example. It is not configuration.
4. If the widget stays mounted for a long time (single-page app), call `load()` again when the user opens it. Production reads the settings once per initialisation, so a change made in the dashboard during an open session applies on the next open.
5. A setting the current UI does not use still has to work in the integration and be present in its state. Example: the UI offers one resend action, but the dashboard has SMS, WhatsApp and call: the state lists all three choices, and the hand-over tells the user so.

## What the user's UI receives

The integration layer turns these fields into state and methods for the user's UI. That hand-over is described in `ui-contract.md`. This skill does not build the UI.
