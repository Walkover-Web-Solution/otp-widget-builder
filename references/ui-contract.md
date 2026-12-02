# UI contract: what the integration layer gives the user's UI

This skill does not build UI. The user builds theirs, in any stack and any design. This file is what they (or the AI that helps them with the UI) need to know to connect it. Hand it over, adapted to the names used in the project. It describes the core module (`templates/msg91-otp-core.js`); the last section covers the production script in headless mode.

Nothing here prescribes a layout, a component structure or a style. It lists inputs, outputs and rules.

## Creating it

```js
import { createOtpWidgetCore } from './msg91-otp-core.js';

const otp = createOtpWidgetCore({
    widgetId: '...',                // from the MSG91 dashboard
    tokenAuth: '...',               // the widget token (not the account authkey)
    environment: 'production',      // or 'test'
    captchaContainer: () => element, // an element of the UI where a captcha box may be shown
    onChange: (state) => {},        // called on every state change: re-render from it
    onSuccess: (payload) => {},     // verified: send the token to your backend
    onFailure: (error) => {},       // API errors, load errors, closed by the user
    identifier: undefined,          // optional prefilled mobile or email
    hideMethod: undefined,          // optional 'mobile' | 'email' when the widget allows both
    requestVariables: undefined,    // optional extra values for the message template
});
```

## Methods the UI calls

| Method | When | Returns |
| --- | --- | --- |
| `load()` | Every time the widget is shown or mounted. Fetches the current dashboard settings | the state |
| `send(identifier)` | User submits a mobile number (international, with or without `+`) or an email | `{ sent, requestId }`, or `{ sent: false, reason }` with `reason` `captcha-pending`, `captcha-site-key-error`, `busy` or `error` |
| `verify(otp)` | User submits the code | `{ verified }` |
| `retry(channel)` | User picks a resend choice from `state.resend.options` | `{ resent }` |
| `close()` | User dismisses the widget | reports the close to `onFailure` |
| `destroy()` | The UI is removed | |
| `getState()`, `getWidgetData()` | Any time | current state; the raw settings |

Every method reports failure through `state.error` and `onFailure`. None throws for an API error.

## State the UI reads

| State | Meaning |
| --- | --- |
| `phase` | `idle`, `loading`, `load-error`, `truecaller` (Truecaller verification running), `identifier` (waiting for a mobile number or email), `code` (waiting for the code, or for the magic link to be used), `verified`, `closed` |
| `busy` | a request is in flight: do not allow another submit |
| `error` | message of the last failure, or `null` |
| `warnings` | configuration problems that did not stop the flow |
| `settings.showMobile`, `settings.showEmail`, `settings.defaultMethod` | which identifier types the dashboard allows |
| `settings.otpLength` | exact number of digits of the code |
| `settings.isMagicLink` | no code is entered; the user follows a link |
| `settings.retryTime`, `settings.retryCount` | resend wait in seconds; number of resends allowed |
| `settings.defaultCountry` | default country (ISO 2) for a phone input |
| `settings.uiAllowed` | `false` when the dashboard forbids showing the widget inside an iframe: do not show it |
| `settings.captchaProvider`, `captcha.mode` | `none`, `hcaptcha`, `recaptcha-enterprise`, `recaptcha`; `visible` means a box appears in the captcha container |
| `captcha.awaitingUser` | send was pressed before the visible captcha was solved |
| `truecaller.status` | `disabled`, `not-applicable`, `in-progress`, `verified`, `fallback` |
| `identifier`, `requestId` | what the code was sent to; the request it belongs to |
| `resend.secondsLeft` | countdown until resend is offered |
| `resend.options` | resend choices once the countdown ends: `[{ channel, name }]` (`name` is `SMS`, `WHATSAPP`, `CALL`, `EMAIL`, or `RESEND`); pass `channel` to `retry()` |
| `resend.hidden` | no more resends (limit reached or already verified) |
| `verifyLocked` | too many wrong codes: no more verify or resend for this request |

## What the UI must respect

1. **Render from the state, not from constants.** Code length, identifier types, resend choices, countdown and captcha all come from the state and can change whenever the dashboard changes.
2. **Provide a captcha container** and keep it in the page whenever `phase` is `identifier`, even if no captcha is enabled today. It must be a normal DOM element, not inside a shadow root (captcha frames do not work there; with Shadow DOM, keep the element in the light DOM and show it through a slot). The integration fills and empties it.
3. **Call `load()` on every open.** Do not cache settings.
4. **Show `error` when it is set, and show success only on `phase === 'verified'`.**
5. **Do not offer an action the state rules out**: no submit while `busy`, no verify while `verifyLocked`, no resend before `resend.options` has entries.
6. **Send the success payload to your own backend** and validate the token there before trusting the user (`api-rules.md`, "Server-side validation").
7. **If the page embeds the widget in an iframe** and Truecaller may be used, the top page must call `installTruecallerParentListener()` once.

Validation of what the user types (a plausible phone number, an email format, digits only for the code) belongs to the UI; the integration sends what it is given and the API decides.

## With the production script (Path A)

The UI calls the globals listed in `production-architecture.md` instead of the methods above, reads settings from `window.getWidgetData()` using `dynamic-config.md`, and passes the id of its captcha element as `captchaRenderId`. The script reports results through callbacks only: it has no state object, no countdown and no Truecaller progress signal, so the UI derives the countdown from `retryTime` and treats a Truecaller result as a call to `success`.
