# Truecaller verification

Source: `core-js/src/truecaller/` (`truecaller-verification.runner.js`, `truecaller.utils.js`, `truecaller.constants.js`) and the Truecaller methods of `core-js/src/core/OTPWidget.js`. Endpoints, status values, poll timings and the message type are in `generated/api-contract.md`. The implementation to copy is `createTruecaller` in `templates/msg91-otp-core.js`.

## What it is

When the dashboard has Truecaller on, the widget tries to verify the visitor through the Truecaller app on their Android phone **before** showing the OTP form, without any tap. If that does not finish, the visitor uses the normal OTP form. There is no Truecaller button and no separate screen in production. Do not add one.

## When it runs

Decided on every load:

1. The `truecaller` field of `getWidgetProcess` must equal 1 (the exact check is in the contract). Otherwise nothing Truecaller-related runs: no session call, no loader, no polling.
2. The device must be able to open the Truecaller app:
   - iPhone / iPad: never.
   - Android (user agent or `userAgentData.platform`): yes.
   - A phone-sized touch device that is sending a desktop user agent ("desktop site" mode): yes.
   - Anything else (desktop): no.
3. It is attempted once per load.

Enabled but device not eligible: skip straight to the OTP form. If an `identifier` was passed in, it is sent automatically as usual.

## The flow

1. **Session.** `GET` the Truecaller session endpoint with `widgetId`, `isMobileSdk` set to 1, and `identifier` (digits only, no `+`) when a mobile number was passed in. The answer may be wrapped in `data`. It is usable when its `type` is `success` (or its `status` is `success` / `verified` and `hasError` is not true).
2. **Request id and deeplink.** The request id is `message`; if that is empty, the `requestNonce` query parameter of `redirection_url`. The deeplink is `deeplink` or `redirection_url`, whichever starts with one of the Truecaller schemes in the contract. No request id or no deeplink: stop and show the OTP form.
3. **Open the app.** Navigate the top-level page to the deeplink (`location.assign`). Inside an iframe: post a message of the type in the contract to the parent with the deeplink, then try `window.top.location`. The top page must run the listener that opens the deeplink (`installTruecallerParentListener` in the core; the production script installs it by itself).
4. **Poll the status.** `GET` the status endpoint with the request id: immediately, then at the interval and for the duration given in the contract, and again whenever the tab becomes visible (the tab is paused while the Truecaller app is in front).
5. **Result.**
   - Verified: `status` is `verified` or `success` (or `type` is `success`) and `message` is a non-empty string. That string is the token. Call the success callback with `{ token, message: token, mobile }` where `mobile` is the digits of the passed identifier or an empty string. Stop polling.
   - Failed: `hasError` true, `type` `error`, or `status` one of the failed values in the contract. Stop polling and show the OTP form.
   - `pending` or `processing`: keep polling.
   - A status call that fails (network, HTTP error) is ignored and polling continues until the time limit.
6. **Time limit.** When the poll duration ends, wait until the tab is visible, make one last status call, and accept a verified answer. Otherwise show the OTP form.

After Truecaller has started on a device, a later fallback does not auto-send an OTP for a prefilled identifier: the visitor presses send.

## States the integration reports

| State | Meaning (and what production's own dialog does) |
| --- | --- |
| In progress (session call or polling) | Verification is running. Production covers its form with a loader reading "Verify with Truecaller" |
| Verified | The success callback fires, like any other success |
| Fallback (failed, rejected, timed out, session error) | The user continues with OTP. Production reports no error here |
| Disabled, or device not eligible | Truecaller never ran |

In the core: `phase === 'truecaller'` is "in progress"; `truecaller.status` is `disabled`, `not-applicable`, `in-progress`, `verified` or `fallback`.

## What is not allowed

- Any code path that claims Truecaller verification without the session call, the deeplink and a verified status answer.
- Treating the app opening, or the user returning to the page, as verification. Only the status endpoint decides.
- Calling the success callback with anything but the token from the status answer.
- Starting the flow when the dashboard has it off, or deciding at generation time whether the code is included. Always include it.

## The failure this skill must prevent

A widget generated while Truecaller was off must run the real flow after it is turned on, with no new build. Because the Truecaller code is always in the widget and the decision is made from each `getWidgetProcess` response, turning it on in the dashboard is enough. Test it (`testing.md`, scenarios T1 to T6).

## With the production script (Path A)

`initSendOTP` runs the same flow in headless mode. It does not tell the page that Truecaller is in progress; the result arrives through `success` with `{ token, message, mobile }`, or nothing happens and the page continues with OTP.

## Testing limits

A real end-to-end run needs an Android phone with the Truecaller app signed in, a widget with Truecaller enabled, and the page served over HTTPS on a host the Truecaller partner configuration allows. Without those, test with mocked session and status answers and say so in the report.
