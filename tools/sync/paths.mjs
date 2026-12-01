import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// This repository is the skill. The widget source is a different (private) repository.
export const SKILL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const GENERATED_DIR = 'references/generated';
export const GENERATED_FILES = ['contract.json', 'api-contract.md', 'widget-process-fields.md'];

export const SOURCE_REPOSITORY = 'Walkover-Web-Solution/OTP-widget-web';
export const SOURCE_BRANCH = 'production-js';

export const SKILL_NAME = 'otp-widget-builder';
export const WIDGET = 'otp';
export const MARKER_FILE = '.msg91/otp-widget.json';
export const SKILL_REPOSITORY = 'Walkover-Web-Solution/otp-widget-builder';
export const SKILL_BRANCH = 'main';
export const SKILL_URL = `https://github.com/${SKILL_REPOSITORY}`;
export const RAW_BASE = `https://raw.githubusercontent.com/${SKILL_REPOSITORY}/${SKILL_BRANCH}`;
export const VERSION_URL = `${RAW_BASE}/version.json`;
export const INSTRUCTIONS_URL = `${RAW_BASE}/SKILL.md`;
export const CONTRACT_URL = `${RAW_BASE}/${GENERATED_DIR}/contract.json`;
export const RELEASE_NOTES_URL = `${SKILL_URL}/blob/${SKILL_BRANCH}/CHANGELOG.md`;

// Where a checkout of the widget source is: --source <dir>, $OTP_WIDGET_SOURCE, or a sibling folder.
export function resolveSourceRoot(argv = process.argv) {
    const flag = argv.indexOf('--source');
    const candidates = [
        flag !== -1 ? argv[flag + 1] : null,
        process.env.OTP_WIDGET_SOURCE,
        path.resolve(SKILL_ROOT, '../OTP-widget-web'),
    ].filter(Boolean);
    return candidates.map((dir) => path.resolve(dir)).find((dir) => existsSync(path.join(dir, 'core-js/src/config/config.js'))) || null;
}
