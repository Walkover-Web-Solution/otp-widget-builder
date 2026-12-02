# Captcha

Source: `core-js/src/core/CaptchaManager.js` and the `sendOtp` method of `core-js/src/core/OTPWidget.js`. Script URLs, the type numbers and the Enterprise action name are in `generated/api-contract.md` ("Values the client compares against"). The implementation to copy is `createCaptcha` in `templates/msg91-otp-core.js`.

## Which provider

Decided on every load from the `getWidgetProcess` response, never at generation time:

1. `captchaValidations` falsy, or no `widgetMeta`: no captcha. Load no script. Send no `token`.
2. Otherwise `widgetMeta.captcha_type` selects the provider.

| `captcha_type` | Provider | Seen by the user | Script loaded | Site key |
| --- | --- | --- | --- | --- |
| `1` | hCaptcha | A checkbox box. Invisible when the widget is headless and has no captcha container | hCaptcha `api.js` with `render=explicit` | The environment's hCaptcha key (`environments.md`); the key in the response only if the environment has none |
| `2` | Google reCAPTCHA Enterprise | Nothing (score-based) | `enterprise.js?render=<site key>` | `widgetMeta.captcha_site_key` from the response. Production does not use an environment key for this type |
| `3` | Google reCAPTCHA | A checkbox box | reCAPTCHA `api.js` | The environment's reCAPTCHA key; the key in the response only if the environment has none |
| missing | none | | | |
| anything else | none: production loads nothing and sends without a token | | | |

Load only the script of the selected provider, and only when it is needed. Do not bundle a provider's npm package as the single captcha implementation; a widget that imports only an hCaptcha component cannot follow a dashboard change.

Site keys belong to an environment. A token made with the production key is rejected by the test API with "Invalid Captcha Token.", and the reverse. See `environments.md`.

## Getting the token and sending it

The token is needed only for the send call, where it is the body field `token`. Resend and verify do not carry it.

| Provider | When the token is produced | If there is no token when the user presses send |
| --- | --- | --- |
| hCaptcha, visible | When the user solves the box (`callback`). Cleared on `expired-callback` and `error-callback` | The send call is not made and no error is raised; the state reports that the captcha is waiting for the user |
| hCaptcha, invisible | `hcaptcha.execute(id, { async: true })` at send time | The send call is not made |
| reCAPTCHA Enterprise | `grecaptcha.enterprise.execute(siteKey, { action })` inside `enterprise.ready`, at every send | The send call is not made. If `execute` throws (bad site key), the error is "Something went wrong! Please contact website support." |
| reCAPTCHA (type 3) | When the user solves the box (`callback`). Cleared on `expired-callback` | The send call is not made |

After a send fails, reset the captcha (`hcaptcha.reset(id)` or `grecaptcha.reset(id)`) and clear the stored token: a token is single-use. reCAPTCHA Enterprise needs no reset.

Never send a request without a token when a supported captcha is enabled, never send a placeholder token, and never skip the captcha because it failed to load: a script that fails to load is a load error.

## Where the box is rendered

A captcha iframe does not work inside a shadow root. Production renders the box into a normal (light DOM) element. The integration needs one element from the user's UI, passed as `captchaContainer`; it fills and empties that element itself. The requirement on the UI (always provide it, keep it in the light DOM) is in `ui-contract.md`. This is the only place where the integration touches the page.

## Switching provider (the failure this skill must prevent)

A widget generated while hCaptcha was enabled must keep working after the dashboard changes to Google reCAPTCHA, with no new build:

1. The next load reads the new `captcha_type`.
2. The old provider's box is removed from the container and its token discarded.
3. The new provider's script is loaded and its token is what the next send carries.

`templates/msg91-otp-core.js` does this in `load()`. Two details found by running the switch in a real browser, both handled in the core and both needed in any port of it:

- hCaptcha's script defines a partial `window.grecaptcha` unless it is loaded with `recaptchacompat=off`. Without that parameter, a later switch to Google reCAPTCHA on the same page finds hCaptcha's object and never loads Google's script. The core adds the parameter to the hCaptcha URL from the contract.
- Google reCAPTCHA refuses to render twice into the same element. Render each time into a new child element of the container.

Loading reCAPTCHA Enterprise and the checkbox reCAPTCHA on one page is not something Google's scripts promise to support. A switch between those two is reliable from the next full page load. Test it (`testing.md`, scenarios C1 to C4). The container is needed even when today's provider is invisible: type `1` and type `3` are visible.

## With the production script (Path A)

`initSendOTP` handles all of the above. Pass `captchaRenderId` (the id of an element in your page) so a visible box has a place to render; without it hCaptcha runs invisibly and a type `3` box is rendered hidden and can never be solved. `window.isCaptchaVerified()` tells you whether a token exists.
