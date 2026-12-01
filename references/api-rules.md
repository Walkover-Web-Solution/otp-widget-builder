# API rules

## One contract, one place

The API contract lives in `generated/contract.json` (machine-readable) and `generated/api-contract.md` (the same content, readable). Both are generated from the production code in `OTP-widget-web@production-js` by `tools/sync/generate.mjs` in this skill's repository, and regenerated when that code changes. No other file in this skill restates an endpoint's payload or response; they link to the contract. If two documents ever disagree, the generated contract wins, and the production code wins over the contract.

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

| Step | What happens | Who |
| --- | --- | --- |
| Production code changes | A scheduled job in the skill's repository regenerates the contract from the widget source. If nothing about the contract changed, nothing happens | GitHub Actions in the skill repository |
| The contract changed | The job opens a pull request with the regenerated files and a drafted release (version bump, `CHANGELOG.md`, `version.json`). A person reviews and merges it | GitHub Actions, then a maintainer |
| An assistant starts a task | It runs `scripts/check-version.mjs` for the project and fetches the published `contract.json` (SKILL.md, Step 0) | The assistant, every run |
| Network not available | It uses the bundled copy and tells the user what it could not check | The assistant |

Limits, stated plainly:

- An installed skill is a set of files on the user's machine. Nothing changes those files until the user updates the skill (README, "Update").
- Nobody is notified of a release. A user learns of one when an assistant runs the check at the start of a session, or when they run `scripts/check-version.mjs` themselves or from a scheduled job they set up.
- The fetch in Step 0 gives the assistant the current API contract for that run. It does not update the skill's instructions or the integration module.
- Offline, or in a sandbox without network access, the bundled files are all there is.

## Server-side validation

The token the widget receives on success (`message` of the verify response, or the Truecaller / one-tap token) proves nothing by itself to the host's backend. The host's server must validate it with MSG91 before trusting the user. That server-side API is not part of the widget code, so it is not in the contract: take its endpoint and authentication from MSG91's documentation or from the user, and never call it from the browser with an account authkey.
