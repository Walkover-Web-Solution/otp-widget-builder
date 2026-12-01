# Testing the integration

This skill adds logic, so its tests are at the level of the integration layer: methods called, requests made, state reported. Tests of how the user's UI looks or behaves belong to the user.

## Honesty rules

- Report a test as passed only if you ran it in this session and saw it pass.
- Label every result **mocked** (fake backend) or **real API** (MSG91 test or production environment).
- A scenario you could not run is "not run", with the reason and what is needed to run it. Never fold it into a passed count.
- Never solve, script or bypass a captcha. For a real send, ask the user to complete the captcha in the browser.
- A real send delivers a real message to a real person. Use the user's own number or email and only when they agree.

## Mocks

- Build mocks from the generated contract and from a real `getWidgetProcess` response of the user's widget. Do not add fields the contract does not list.
- A mock backend must reject any request that is not in the contract (wrong path, extra or missing field). That turns every test run into a check for invented APIs.
- Mocks live in test files only.

## Required scenarios

"Change the settings" means: change what the mocked `getWidgetProcess` returns (or the real dashboard), call `load()` again, and change no code.

| Id | Scenario | Pass when |
| --- | --- | --- |
| C1 | hCaptcha on | Only the hCaptcha script is loaded; send is not called before a token exists; the send body carries the token |
| C2 | Google reCAPTCHA on (type 2 and type 3) | Only that provider's script is loaded; type 2 gets its site key from the response and a fresh token per send; type 3 waits for the user |
| C3 | Switch hCaptcha to Google reCAPTCHA | After reload the old provider is cleared and the token sent comes from the new provider |
| C4 | Captcha off | No captcha script; no `token` in the body |
| T1 | Truecaller off | No Truecaller request on any device |
| T2 | Truecaller on, Android | Session call with the right query; deeplink opened; status polled; verified answer calls success with the token |
| T3 | Truecaller on, rejected / timed out / session error | State returns to the identifier step; success not called |
| T4 | Truecaller on, desktop and iPhone | Flow not started |
| T5 | Switch Truecaller off to on | After reload the flow of T2 runs |
| T6 | Truecaller in an iframe | Parent receives the message and opens the deeplink |
| S1 | OTP length 4, then 6 | The setting in the state follows |
| S2 | Mobile only, email only, both | The allowed identifier types in the state follow `processType.value` |
| S3 | Magic Link | No verify step; close reports `magicLinkSent` |
| S4 | Widget type 1 and 2 | One resend choice with channel `null`; or the channel choices from `processes[]` |
| S5 | `retryTime` and `retryCount` changed | Countdown length and number of resends follow |
| S6 | A changed response on reload | Every setting above follows without a code change; `getWidgetProcess` is called on each load |
| F1 | Verify success | Success callback with the verify response; timers stopped |
| F2 | Verify failure: `type: 'error'` in a 200 response, and an HTTP 4xx | Error in the state; success not called; another attempt is possible |
| F3 | Verify limit code | Verify and resend locked |
| F4 | Resend | Correct channel sent; countdown restarts; ends at the limit; "already verified" ends it |
| E1 | `getWidgetProcess` returns `type: 'error'` | Load-error state; failure callback; no default settings used |
| E2 | Network error or 5xx | One retry on the backup host; if that fails too, the error is reported |
| E3 | Non-JSON response | Error reported, no crash, no success |
| E4 | Unknown captcha type; visible captcha with no container | Handled as `captcha.md` says |
| N1 | Nothing invented | Every request made during the run exists in the contract, with no extra field |
| N2 | Nothing frozen | Search the project's logic for literals of settings: a fixed OTP length, a fixed channel list, a fixed wait, a single captcha import. None may remain |

The core module is tested with these scenarios in this skill's repository (`tools/test/`). When you use the core unchanged, run N1 and N2 on the project and at least C1, C3, T1, S6, F1, F2 and E1 through the project's own wrapper. When you port or wrap the core in another language or form, run all of them.

## Real API checks

With a widget id and token for the test environment:

1. `getWidgetProcess` returns settings (read-only, always safe to run).
2. The captcha provider in the state is the one the dashboard selects.
3. With the user completing the captcha in their UI and agreeing to receive a message: send, a wrong code (expect an error), the right code (expect success), and one resend.
4. Ask the user to change a dashboard setting (captcha provider, OTP length) and load again: the state follows.

Steps 3 and 4 need the user's UI or a page of theirs; this skill does not build one for testing. Truecaller needs a signed-in Android phone and cannot be completed from a desktop browser (`truecaller.md`).

## Report format

| Scenario | Result | Mode | Notes |
| --- | --- | --- | --- |
| C3 switch hCaptcha to reCAPTCHA | pass | mocked | |
| E1 wrong environment | pass | real API | |
| T2 Truecaller on, Android | not run | real API | needs an Android device with Truecaller |

End with the contract `sourceHash` you built against.
