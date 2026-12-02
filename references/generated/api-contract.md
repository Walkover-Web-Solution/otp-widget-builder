<!-- GENERATED FILE. Do not edit by hand.
     Source: Walkover-Web-Solution/OTP-widget-web@production-js, 10 files under core-js/src (contract hash d0122b277ce2cc6c).
     Rendered from the contract the widget source publishes. Update: npm run skill:sync -->

# MSG91 OTP widget API contract

This is what the production widget (`core-js/src`, branch `production-js`) sends and reads. It is derived from the client code, not from a backend specification: a field listed here is one the client uses, and a field not listed here is one the client never touches. Do not use an endpoint, parameter, header or response field that is absent from this file.

Contract hash: `d0122b277ce2cc6c` (`source.sourceHash` in `contract.json`). It changes only when something in this contract changes.

## Transport

| Item | Value in the code |
| --- | --- |
| Base URL | Build env `OTP_PROVIDER_API_URL` joined with `OTP_PROVIDER_MSG_MID_PROXY` (default `/api/v5`). When the env is unset the code uses `https://test.msg91.com/api/v5`. Deployed values: `../environments.md`. |
| Headers on every call | `Accept: application/json`, `Content-Type: application/json`, `tokenAuth: <tokenAuth>` |
| `fetch` credentials | `omit` |
| HTTP error (`!response.ok`) | The service throws `{ status: response.status, message: data.message || data.errors?.[0] || 'Request failed', data: data }` |
| Backup host | `https://msg91backup.phone91.com/api/v5`. Used when `status === 0 || (typeof status === 'number' && status >= 500)` (status 0 means `fetch` rejected). The same request is repeated once on the backup host, and every later call of that widget instance goes to the backup host. A 4xx never triggers it. The URL is hard-coded, so it applies to every build. |

## Endpoints

### GET /widget/getWidgetProcess

- Service method: `OTPService.getWidgetData()`; called from `init()`.
- Query: `widgetId`.
- No request body.
- Response fields the client reads: `data`, `type`.

### POST /widget/sendOtp

- Service method: `OTPService.sendOtp()`; called from `sendOtp()`.
- JSON body: `tokenAuth`, `widgetId`, `identifier`; only when present: `requestVariables`, `token`.
- Response fields the client reads: `access-token`, `data`, `invisibleVerified`, `message`, `reqId`, `requestId`, `request_id`, `type`.

### POST /widget/verifyOtp

- Service method: `OTPService.verifyOtp()`; called from `verifyOtp()`.
- JSON body: `tokenAuth`, `widgetId`, `otp`, `reqId`.
- Response fields the client reads: `code`, `message`, `type`.

### POST /widget/retryOtp

- Service method: `OTPService.retryOtp()`; called from `retryOtp()`.
- JSON body: `tokenAuth`, `widgetId`, `reqId`, `retryChannel`; only when present: `requestVariables`.
- Response fields the client reads: `code`, `message`, `type`.

### POST /widget/isOneTapAuthenticated

- Service method: `OTPService.isOneTapAuthenticated()`; called from `oneTapWhatsappVerification()`, `startExposedOneTapPolling()`, `checkInitialVerificationStatus()`, `startOneTapPolling()`.
- JSON body: `requestId`, `tokenAuth`.
- Response fields the client reads: `message`, `type`, `verified`.

### GET /widget/getTruecallerSession

- Service method: `OTPService.getTruecallerSession()`; called from `attemptVerification()`.
- Query: `widgetId`, `isMobileSdk`; optional: `identifier`.
- No request body.
- Response fields the client reads: `deeplink`, `hasError`, `message`, `redirection_url`, `status`, `type`.

### GET /widget/truecallerStatus/{requestId}

- Service method: `OTPService.getTruecallerStatusPoll()`; called from `startStatusPolling()`, `handlePollTimeout()`, `attachVisibilityPoll()`.
- No request body.
- Response fields the client reads: `deeplink`, `hasError`, `message`, `redirection_url`, `status`, `type`.

## Values the client compares against

| What | Value |
| --- | --- |
| Verify limit reached (verify locked, resend hidden) | response or error `code` `704` |
| `message` values with a meaning | `Already Verified`, `OTP verified successfully`, `Verification Expired`, `Verification Pending`, `matches:/already verified/i`, `startsWith:eyJ` |
| Retry channel codes (`retryChannel`) | `3` EMAIL, `4` CALL, `11` SMS, `12` WHATSAPP |
| Retry processes | `processes[]` items whose `processVia.value` is `5` |
| One-tap poll interval | 2000 ms |
| Captcha types handled | `1`, `2`, `3` |
| Captcha scripts | `https://js.hcaptcha.com/1/api.js?render=explicit`, `https://www.google.com/recaptcha/api.js`, `https://www.google.com/recaptcha/enterprise.js?render=:siteKey` |
| reCAPTCHA Enterprise action | `sendOtp` |
| Truecaller enabled when | `Number(widgetData.truecaller) === 1` |
| Truecaller deeplink schemes | `truecallersdk:`, `truecaller:` |
| Truecaller status values | `error`, `fail`, `failed`, `pending`, `processing`, `rejected`, `success`, `user_rejected`, `verified` |
| Truecaller poll | every 1000 ms for 10000 ms (10000 ms on hosts outside `msg91.com`, `phone91.com`) |
| Truecaller iframe message type | `MSG91_TC_VERIFY` |

## `initSendOTP` (the published script)

- Required options: `tokenAuth`, `widgetId`, `success`.
- Globals it defines: `initSendOTP`, `sendOtp`, `verifyOtp`, `retryOtp`, `getWidgetData`, `isCaptchaVerified`, `oneTapWhatsappVerification`, `destroyOTPWidget`.
- Every other option is forwarded as `requestVariables` unless it is one of: `widgetId`, `tokenAuth`, `identifier`, `failure`, `success`, `exposeMethods`, `apiUrl`, `hcaptchaSiteKey`, `recaptchaEnterpriseScriptUrl`, `recaptchaEnterpriseSiteKey`, `recaptchaV3SiteKey`, `production`, `fallbackApiUrl`, `useShadowDOM`.
