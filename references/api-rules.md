# API rules

## One contract, one place

The API contract lives in `generated/contract.json` (machine-readable) and `generated/api-contract.md` (the same content, readable). The contract is generated from the production code in the widget's own repository and published with the widget; this skill carries a copy and a readable rendering of it. No other file in this skill restates an endpoint's payload or response; they link to the contract. If two documents ever disagree, the generated contract wins, and the production code wins over the contract.

The contract is derived from the client code. It lists what the production widget sends and what it reads. It is not a backend specification, so it does not list fields the backend accepts or returns that the widget does not use.

## Before you use an API

For every call you write or review, check all of these against the contract:

- the HTTP method and path;
- every query parameter and body field, and that none is missing or extra;
- the headers (`tokenAuth` is a header on every call and also a body field where the contract lists it);
- every response field you read, and every value you compare it with.

If the user's project already has API code, check it the same way before changing anything around it. If you have access to the production repository, the code is the final authority: `core-js/src/config/config.js` (paths), `core-js/src/services/OTPService.js` (transport), `core-js/src/core/OTPWidget.js` (payloads and response handling).

## When something is missing or unclear

Stop and report. Say exactly what you looked for, where you looked, and what you need from the user or from MSG91. Then continue with the parts that do not depend on it.

Never do any of these:

- make up an endpoint, parameter, header or response field, or copy one from another product or an older API (MSG91's server-side OTP API and the paths in older READMEs are not what the widget calls);
- call a different API "as a fallback" when the real one fails;
- return a mocked or hard-coded response in production code;
- treat an error as success, swallow an error, or retry silently until something works;
- add a field because a backend "probably" accepts it.

## What counts as a failure

- An HTTP status outside 2xx. The error carries `status`, `message` and `data` as described under Transport in the contract.
- HTTP 200 with `type: 'error'` in the body. The MSG91 widget API uses this often (wrong environment, invalid captcha token, wrong OTP). Check `type` on every response.
- A response that is not JSON.

Each of these must be exposed to the UI as an error in the state and reach the host as a failure callback. The verify call succeeded only when the response says so in the way `otp-flow.md` describes.

## The backup host

Production retries a request once on a second host when the first attempt fails with a network error or an HTTP 5xx, then keeps using that host for the rest of the widget instance. The exact URL and condition are in the contract under Transport. That is the only fallback production has. Reproduce it exactly or not at all: do not extend it to 4xx responses, do not add more hosts, do not retry more than once.

## Keeping the contract and the skill current

The widget's own repository owns the version metadata, the release notes, the check script and the API contract, and its deployment publishes them next to the widget script (URLs in SKILL.md, Step 0). This skill holds copies.

| Step | What happens | Who |
| --- | --- | --- |
| The widget's code changes something integrations depend on | The widget repository's check fails until a release is cut in the same pull request: contract regenerated, an entry in the version file and release notes, with migration steps when it is breaking | Widget developers |
| That change is deployed | The published URLs serve the new version | Widget deployment |
| The skill repository syncs | A scheduled job copies the published files into the skill and opens a pull request; its tests fail if the integration module no longer matches the contract | GitHub Actions, then a maintainer |
| An assistant starts a task | It runs the version check for the project and fetches the published contract (SKILL.md, Step 0) | The assistant, every run |
| Network not available | It uses the bundled copies and tells the user what it could not check | The assistant |

Limits, stated plainly:

- An installed skill is a set of files on the user's machine. Nothing changes those files until the user updates the skill (README, "Update").
- A generated widget does not change by itself either.
- Nobody is notified of a release. A user learns of one when an assistant runs the check at the start of a session, or when they run the check script themselves or from a scheduled job they set up.
- The fetch in Step 0 gives the assistant the current API contract for that run. It does not update the skill's instructions or the integration module.
- Offline, or in a sandbox without network access, the bundled files are all there is.

## Server-side validation

The token the widget receives on success (`message` of the verify response, or the Truecaller / one-tap token) proves nothing by itself to the host's backend. The host's server must validate it with MSG91 before trusting the user. That server-side API is not part of the widget code, so it is not in the contract: take its endpoint and authentication from MSG91's documentation or from the user, and never call it from the browser with an account authkey.
