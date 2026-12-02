# OTP Widget Builder

A skill for AI coding assistants. It adds the **backend side of an MSG91 OTP verification widget** to your project: the API calls, authentication, the widget's live dashboard settings (captcha provider, Truecaller, OTP length, channels, resend timer), validation and resend rules, using only the calls the production MSG91 widget makes.

**Backend only.** You design and build the UI yourself, with any tool or AI you like. The skill gives you a tested integration module and a short contract (methods to call, state to read) that any UI can use. It does not generate or change UI.

## Install

With the skills CLI:

```bash
npx skills add Walkover-Web-Solution/otp-widget-builder --skill otp-widget-builder
```

Add `-g` for a global install instead of a project-local one.

Or copy this repository's contents into your assistant's skills folder (for Claude Code: `.claude/skills/otp-widget-builder/`). `SKILL.md` is at the root; it needs `references/`, `templates/`, `scripts/` and `version.json` next to it.

## Use

Ask your assistant, for example: "Add the MSG91 OTP widget backend to this project." You need a widget id and its `tokenAuth` from the MSG91 dashboard (the widget token, not your account authkey).

The assistant copies `templates/msg91-otp-core.js` into your project, wires your widget id and token, writes `.msg91/otp-widget.json` (which version generated the integration), and hands you the list of methods and state your UI uses.

## Versions and updates

The OTP widget publishes its own version information next to the widget script. That is the source of truth; this repository carries copies.

| What | URL |
| --- | --- |
| Version metadata | `https://verify.msg91.com/skill/version.json` |
| Release notes | `https://verify.msg91.com/skill/CHANGELOG.md` |
| Version check script | `https://verify.msg91.com/skill/check-version.mjs` |

Check a project against the latest release, from the project folder:

```bash
curl -fsSL https://verify.msg91.com/skill/check-version.mjs -o check-version.mjs
```

```bash
node check-version.mjs
```

It reads `.msg91/otp-widget.json`, lists the releases since, and says which affect your widget, which are required, and how to migrate. It makes one GET request and sends nothing about your project. The assistant runs the same check (from `scripts/`) at the start of every session on a project that has the marker.

Update the skill itself by running the install command again, or by replacing the copied folder.

What this does and does not do:

- Nothing notifies you of a release. You find out when an assistant runs the check, or when you run it yourself or from a scheduled job you set up.
- An installed copy of the skill does not refresh itself, and a generated widget does not update itself.
- An update changes only the integration file the skill added. Your UI and your own code are not touched; if you edited the integration file, the check says so and the assistant merges instead of overwriting.
- The checks need network access to `verify.msg91.com`.

## Contents

```
SKILL.md                       rules and workflow for the assistant
references/                    logic: runtime settings, captcha, Truecaller, flow, UI contract, testing
references/generated/          API contract generated from the production widget code
templates/msg91-otp-core.js    the integration module, tested, copied unchanged into projects
scripts/                       check-version and write-marker, run by the assistant
version.json, CHANGELOG.md     copies of what the widget publishes
tools/                         for maintainers of this repository (see tools/README.md)
```

## Security

- Your backend must validate the token the widget returns before trusting the user.
- Never put an MSG91 account authkey in browser code or paste production secrets into a chat.

## License

[MIT](LICENSE)
