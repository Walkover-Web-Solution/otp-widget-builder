# OTP flow: send, verify, resend, timer, errors

Source: `core-js/src/core/OTPWidget.js` (flow) and the logic parts of `core-js/src/core/UIManager.js`. Requests and response fields: `generated/api-contract.md`. Implementation to copy: `templates/msg91-otp-core.js`. This file covers logic only; how any of it looks is the user's decision.

## Order of events on load

1. Fetch the settings (`dynamic-config.md`). Failure: load-error state, failure callback.
2. Start Truecaller if enabled and the device is eligible (`truecaller.md`). It starts before the captcha loads.
3. Initialise the captcha the settings ask for (`captcha.md`).
4. If an `identifier` was passed in and Truecaller is not running, send automatically when the identifier fits the widget: any identifier when both methods are allowed, a number when mobile only, an email when email only.

## Identifier

- Mobile: a full international number. The dialog sends it **without** the leading `+`; the core does the same. The headless script sends what it is given.
- Email: sent as typed.
- Which types are allowed comes from `processType.value`. The option `hideMethod` (`'mobile'` or `'email'`) removes one of them only when both are allowed.
- Production's dialog rejects an invalid mobile number ("Please enter valid mobile number") and an empty or malformed email ("Email field is required", "Enter valid email") before sending. Input validation is done where the input is, in the user's UI; the integration refuses only an empty identifier.
- Production's dialog picks a default country by looking up the visitor's IP with two third-party services and falls back to `defaultCountry.iso2`. The integration exposes `defaultCountry.iso2` only.

## Send

1. Get the captcha token (`captcha.md`). No token: do not call the API.
2. Call the send endpoint. `requestVariables` is included only when the widget type is not `'1'` and the host passed extra values.
3. Success is `type === 'success'`. The request id is `message` (production also accepts `request_id`, `requestId` or `reqId` from `data`). Keep it: resend and verify need it.
4. If the response has `invisibleVerified` and `access-token`, the user is already verified: call success with the response, `message` replaced by the access token and `referenceId` set to the original `message`. No code step follows.
5. Otherwise move to the code step and start the resend countdown. If one-tap is enabled, start it (below).
6. Failure: expose the API's message, reset the captcha, call the failure callback, stay on the identifier step.

## Code rules

- OTP widgets: the code is digits only and exactly `otpLength` long. Production's dialog does not allow a verify attempt with any other length.
- Magic Link widgets: there is no code and no verify call; the user follows the link they received.

## Verify

- Call the verify endpoint with the code and the request id.
- Success is `type === 'success'`, or `message` equal to the success sentence listed in the contract. Call success with the whole response; its `message` is the token for the host's backend.
- Failure: expose the API's message. If the error `code` is the verify-limit code in the contract, lock: no further verify and no resend for this request.
- The OTP's expiry is enforced by the server. Production has no client-side expiry.

## Resend and timer

- After a send and after each successful resend, count down from `retryTime` seconds, one second at a time.
- At zero, if fewer than `retryCount` resends were used, the resend choices become available:
  - widget type `'1'`: one choice that sends `retryChannel: null` (production labels it "Get Via Call" for mobile and "Resend OTP" for email);
  - otherwise: the retry channels from `processes[]` (`dynamic-config.md`), each sending its channel code.
- A resend counts when it is requested, even if it fails.
- After a successful resend: restart the countdown, or stop offering resend when the limit is reached. Asking for more than the limit is refused locally with "Retry limit reached".
- Any resend response or error with the verify-limit code locks verify and resend. A message matching "already verified" ends resend.
- Stop the timer on success, close and destroy.

## WhatsApp one-tap

When `oneTapVerification` is set, after a send call the one-tap status endpoint with the request id and `tokenAuth`:

- `type` not `success`: failure callback, stop.
- `message` is "Verification Pending" and `verified` is false: repeat at the interval in the contract.
- `verified` true and `message` starts with `eyJ` or is "Already Verified": success, with `message` as the payload.
- `message` is "Verification Expired": failure callback with that message, close.

## Close

Closing calls the failure callback with `{ code: 0, closeByUser: true, magicLinkSent, message }`. `magicLinkSent` is true when the widget is Magic Link and a send happened; the message is then "Magic Link Sent.", otherwise "User cancelled the verification process."

## Callbacks

| Event | Payload |
| --- | --- |
| Verified by OTP | The verify response |
| Invisible verification | The send response with `message` = access token and `referenceId` |
| One-tap | The token string |
| Truecaller | `{ token, message, mobile }` |
| API returned `type: 'error'` | That response body |
| HTTP error | `{ status, message, data, error }` where `error` equals `data` |
| Closed by the user | The close object above |

## Requests in flight and errors

- Production's dialog does not block a second click while a request is running. The core does: it reports `busy` and refuses a second call until the first finishes.
- Every failure sets the error in the state and calls the failure callback. Nothing reports success except the events in the Callbacks table.
