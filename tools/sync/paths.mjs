import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// This repository is the skill. The widget source is a different (private) repository, and it is
// the one that owns and publishes the version metadata, the release notes, the check script and
// the API contract. This repository holds copies of them (tools/sync/pull.mjs).
export const SKILL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const GENERATED_DIR = 'references/generated';
export const GENERATED_FILES = ['contract.json', 'api-contract.md', 'widget-process-fields.md'];

export const SOURCE_REPOSITORY = 'Walkover-Web-Solution/OTP-widget-web';
export const SOURCE_BRANCH = 'production-js';
export const SOURCE_PUBLISHED_DIR = 'core-js/public/skill';
// file in the source's published folder -> where its copy lives here
export const PULLED_FILES = {
    'version.json': 'version.json',
    'CHANGELOG.txt': 'CHANGELOG.md',
    'contract.json': `${GENERATED_DIR}/contract.json`,
    'check-version.js': 'scripts/check-version.mjs',
};

export const SKILL_NAME = 'otp-widget-builder';
export const WIDGET = 'otp';
export const MARKER_FILE = '.msg91/otp-widget.json';
export const SKILL_REPOSITORY = 'Walkover-Web-Solution/otp-widget-builder';
export const SKILL_BRANCH = 'main';
export const SKILL_URL = `https://github.com/${SKILL_REPOSITORY}`;
export const RAW_BASE = `https://raw.githubusercontent.com/${SKILL_REPOSITORY}/${SKILL_BRANCH}`;
export const INSTRUCTIONS_URL = `${RAW_BASE}/SKILL.md`;

// Published by the production widget deployment, next to otp-provider.js.
export const PUBLISHED_BASE = 'https://verify.msg91.com/skill';
export const VERSION_URL = `${PUBLISHED_BASE}/version.json`;
export const RELEASE_NOTES_URL = `${PUBLISHED_BASE}/CHANGELOG.txt`;
export const CONTRACT_URL = `${PUBLISHED_BASE}/contract.json`;
export const CHECK_SCRIPT_URL = `${PUBLISHED_BASE}/check-version.js`;

// Where a checkout of the widget source is: --source <dir>, $OTP_WIDGET_SOURCE, or a sibling folder.
export function resolveSourceRoot(argv = process.argv) {
    const flag = argv.indexOf('--source');
    const candidates = [
        flag !== -1 ? argv[flag + 1] : null,
        process.env.OTP_WIDGET_SOURCE,
        path.resolve(SKILL_ROOT, '../OTP-widget-web'),
    ].filter(Boolean);
    return candidates.map((dir) => path.resolve(dir)).find((dir) => existsSync(path.join(dir, SOURCE_PUBLISHED_DIR, 'version.json'))) || null;
}
