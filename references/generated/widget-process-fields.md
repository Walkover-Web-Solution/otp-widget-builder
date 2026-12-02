<!-- GENERATED FILE. Do not edit by hand.
     Source: Walkover-Web-Solution/OTP-widget-web@production-js, 10 files under core-js/src (contract hash d0122b277ce2cc6c).
     Rendered from the contract the widget source publishes. Update: npm run skill:sync -->

# `getWidgetProcess` fields the production widget reads

Every path below is read somewhere in `core-js/src`. The widget takes the settings object from `response.data`, or from the response itself when there is no `data`. A field of the API response that is not in this table is not used by production: do not build behaviour on it. What each field does is described in `../dynamic-config.md`, which must cover exactly this list (checked by `npm run skill:check` in the skill repository).

| Field path | Read in |
| --- | --- |
| `captchaValidations` | `core/OTPWidget.js` |
| `companyId` | `core/OTPWidget.js` |
| `defaultCountry.iso2` | `core/IntlPhoneManager.js` |
| `iFrame` | `core/OTPWidget.js` |
| `oneTapVerification` | `core/OTPWidget.js` |
| `otpLength` | `core/OTPWidget.js`, `core/UIManager.js` |
| `processType.value` | `core/OTPWidget.js`, `core/UIManager.js` |
| `processes[].channel.name` | `core/UIManager.js` |
| `processes[].channel.value` | `core/UIManager.js` |
| `processes[].processVia.value` | `core/UIManager.js` |
| `retryCount` | `core/OTPWidget.js`, `core/UIManager.js` |
| `retryTime` | `core/OTPWidget.js`, `core/UIManager.js` |
| `truecaller` | `truecaller/truecaller.utils.js` |
| `verificationType` | `core/OTPWidget.js`, `core/UIManager.js` |
| `widgetMeta.captcha_site_key` | `core/CaptchaManager.js` |
| `widgetMeta.captcha_type` | `core/CaptchaManager.js` |
| `widgetMeta.siteKey` | `core/CaptchaManager.js` |
| `widgetType.value` | `core/OTPWidget.js`, `core/UIManager.js` |

## Defaults the code applies when a field is missing

| Field | Default |
| --- | --- |
| `retryTime` | 25 seconds |
| `retryCount` | 2 |
| `otpLength` | 4 |
| `processType.value` | `1` |
