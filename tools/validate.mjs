#!/usr/bin/env node
// Validates the OTP Widget Builder skill: structure, links, version files, and that the hand-written
// files and the integration module use nothing the production contract lacks. With a checkout of
// the widget source (--source <dir>, $OTP_WIDGET_SOURCE or ../OTP-widget-web) it also checks that
// the generated references are current.
//   node tools/validate.mjs [--source <dir>]
// version.json, CHANGELOG.md, the contract and scripts/check-version.mjs are copies of what the
// widget source publishes; they are checked for shape here and for freshness with a source checkout.
// Exits 1 and prints every problem when validation fails.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { outOfDate } from './sync/pull.mjs';
import {
    CONTRACT_URL, GENERATED_DIR, GENERATED_FILES, INSTRUCTIONS_URL, MARKER_FILE, RELEASE_NOTES_URL, SKILL_NAME, SKILL_ROOT, SKILL_URL,
    VERSION_URL, WIDGET, resolveSourceRoot,
} from './sync/paths.mjs';

const STUB = `plugins/${SKILL_NAME}/skills/${SKILL_NAME}/SKILL.md`;
const HAND_WRITTEN_DIRS = ['references', 'templates', 'scripts'];

const REQUIRED_FILES = [
    'SKILL.md',
    'references/api-rules.md',
    'references/dynamic-config.md',
    'references/otp-flow.md',
    'references/captcha.md',
    'references/truecaller.md',
    'references/environments.md',
    'references/production-architecture.md',
    'references/testing.md',
    'references/ui-contract.md',
    'templates/msg91-otp-core.js',
    'scripts/check-version.mjs',
    'scripts/check-version.sh',
    'scripts/write-marker.mjs',
    'version.json',
    'CHANGELOG.md',
    'README.md',
    STUB,
    ...GENERATED_FILES.map((name) => `references/generated/${name}`),
];

// Hosts that may appear in the skill besides those in the contract.
const ALLOWED_HOSTS = [
    'control.msg91.com', // production API (build env, see environments.md)
    'verify.msg91.com', // published production script
    'raw.githubusercontent.com',
    'github.com',
    'js.hcaptcha.com',
    'www.google.com',
];

function walk(dir) {
    return readdirSync(dir).flatMap((name) => {
        const full = path.join(dir, name);
        return statSync(full).isDirectory() ? walk(full) : [full];
    });
}

export function validateSkill(skillRoot = SKILL_ROOT, sourceRoot = null) {
    const problems = [];
    const repoRoot = skillRoot;
    const read = (relative) => readFileSync(path.join(skillRoot, relative), 'utf8');
    const problem = (message) => problems.push(message);

    // 1. Structure
    const missing = REQUIRED_FILES.filter((relative) => !existsSync(path.join(skillRoot, relative)));
    missing.forEach((relative) => problem(`missing file: ${relative}`));
    if (missing.length) {
        return problems;
    }
    // Everything a user installs: the repository minus maintainer tooling.
    const skillFiles = walk(skillRoot).filter((full) => !/^(\.git|\.github|\.widget-source|node_modules|tools)\//.test(path.relative(skillRoot, full)));
    const skill = read('SKILL.md');
    const frontmatter = skill.match(/^---\n([\s\S]*?)\n---\n/);
    if (!frontmatter) {
        problem('SKILL.md: missing YAML frontmatter');
    } else {
        const name = frontmatter[1].match(/^name:\s*(.+)$/m)?.[1].trim();
        const description = frontmatter[1].match(/^description:\s*(.+)$/m)?.[1].trim() || '';
        if (name !== SKILL_NAME) {
            problem(`SKILL.md: name "${name}" must be "${SKILL_NAME}"`);
        }
        if (!description || description.length > 1024) {
            problem('SKILL.md: description is required and must be at most 1024 characters');
        }
    }
    // The skill is backend-only: it ships logic and instructions, never UI files.
    if (!/\*\*Backend only\.\*\*/.test(skill)) {
        problem('SKILL.md: the "Backend only" rule is missing');
    }
    skillFiles
        .filter((full) => /\.(html?|css|scss|vue|svelte|jsx|tsx)$/.test(full))
        .forEach((full) => problem(`UI file in the skill: ${path.relative(repoRoot, full)} (the skill is backend-only)`));
    if (skill.split('\n').length > 500) {
        problem('SKILL.md: longer than 500 lines; move detail into references/');
    }
    // The old plugin path keeps a pointer so earlier installs and links still lead here.
    const stub = read(STUB);
    if (!stub.includes(INSTRUCTIONS_URL) || !new RegExp(`^name:\\s*${SKILL_NAME}$`, 'm').test(stub) || stub.split('\n').length > 40) {
        problem(`${STUB}: must be a short pointer to ${INSTRUCTIONS_URL}`);
    }
    try {
        const marketplace = JSON.parse(readFileSync(path.join(repoRoot, '.claude-plugin/marketplace.json'), 'utf8'));
        const plugin = JSON.parse(readFileSync(path.join(repoRoot, `plugins/${SKILL_NAME}/.claude-plugin/plugin.json`), 'utf8'));
        if (!marketplace.plugins?.some((entry) => entry.source === `./plugins/${SKILL_NAME}`) || plugin.name !== SKILL_NAME || 'version' in plugin) {
            problem('plugin manifests: marketplace must list ./plugins/<name>, and plugin.json must not set "version"');
        }
    } catch (error) {
        problem(`plugin manifests: ${error.message}`);
    }

    // 2. The copies of what the widget source publishes are current (needs the source) and
    //    only the expected files exist in the generated folder
    if (sourceRoot) {
        try {
            outOfDate(skillRoot, sourceRoot).forEach((file) => problem(`out of date with the widget source: ${file} (run "npm run skill:sync")`));
        } catch (error) {
            problem(`sync check failed: ${error.message}`);
            return problems;
        }
    }
    readdirSync(path.join(repoRoot, GENERATED_DIR))
        .filter((name) => !GENERATED_FILES.includes(name))
        .forEach((name) => problem(`unexpected file in ${GENERATED_DIR}: ${name} (hand-written files do not belong there)`));

    const contract = JSON.parse(read('references/generated/contract.json'));
    const handWritten = ['SKILL.md', 'README.md', ...HAND_WRITTEN_DIRS.flatMap((dir) => walk(path.join(skillRoot, dir)).map((full) => path.relative(skillRoot, full)))]
        .filter((relative) => !relative.startsWith(`${GENERATED_DIR}/`) && /\.(md|js|mjs|sh)$/.test(relative));

    // 3. Links and referenced paths resolve
    handWritten.filter((relative) => relative.endsWith('.md')).forEach((relative) => {
        const text = read(relative);
        const baseDir = path.dirname(path.join(skillRoot, relative));
        const targets = new Set();
        [...text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].forEach((m) => targets.add(m[1]));
        [...text.matchAll(/`((?:\.\.\/|references\/|templates\/|scripts\/|generated\/)[\w./-]+\.(?:md|js|mjs|sh|json))`/g)].forEach((m) => targets.add(m[1]));
        targets.forEach((target) => {
            if (/^[a-z]+:/i.test(target)) {
                return;
            }
            const candidates = [path.resolve(baseDir, target), path.resolve(skillRoot, target)];
            if (!candidates.some((candidate) => existsSync(candidate))) {
                problem(`${relative}: broken reference "${target}"`);
            }
        });
    });

    // 4. Field map covers exactly the fields production reads
    const mapBlock = read('references/dynamic-config.md').match(/<!-- field-map:start -->([\s\S]*?)<!-- field-map:end -->/);
    if (!mapBlock) {
        problem('references/dynamic-config.md: field-map markers not found');
    } else {
        const documented = [...mapBlock[1].matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]);
        const real = contract.widgetProcessFields.map((field) => field.path);
        real.filter((field) => !documented.includes(field))
            .forEach((field) => problem(`dynamic-config.md: production reads "${field}" but the field map does not describe it`));
        documented.filter((field) => !real.includes(field))
            .forEach((field) => problem(`dynamic-config.md: field map describes "${field}", which production does not read`));
    }

    // 5. Nothing invented: endpoints and hosts in hand-written files and templates exist in the contract
    const endpointNames = contract.endpoints.map((endpoint) => endpoint.path.split('/')[2]);
    const contractHosts = [contract.transport.defaultApiUrlWhenEnvUnset, contract.transport.fallbackApiUrl, ...contract.captcha.scriptUrls]
        .map((url) => new URL(url).host);
    handWritten.forEach((relative) => {
        const text = read(relative);
        [...text.matchAll(/\bwidget\/([A-Za-z]+)/g)].forEach((m) => {
            if (!endpointNames.includes(m[1])) {
                problem(`${relative}: mentions endpoint "widget/${m[1]}", which is not in the production contract`);
            }
        });
        [...text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].forEach((m) => {
            const host = m[1].toLowerCase();
            if (!contractHosts.includes(host) && !ALLOWED_HOSTS.includes(host)) {
                problem(`${relative}: mentions host "${host}", which is neither in the contract nor in ALLOWED_HOSTS`);
            }
        });
    });

    // 6. The core template implements every endpoint and agrees with the contract's constants
    const core = read('templates/msg91-otp-core.js');
    contract.endpoints.forEach((endpoint) => {
        if (!core.includes(endpoint.path.replace(/\{\w+\}$/, ''))) {
            problem(`templates/msg91-otp-core.js: does not implement ${endpoint.method} ${endpoint.path}; production added or renamed it`);
        }
    });
    const expectInCore = {
        'backup host': contract.transport.fallbackApiUrl,
        'default test API URL': contract.transport.defaultApiUrlWhenEnvUnset,
        'reCAPTCHA Enterprise script': contract.transport.recaptchaEnterpriseScriptUrl,
        'verify limit code': `VERIFY_LIMIT_CODE = ${contract.verifyLimitCode}`,
        'one-tap poll interval': `ONE_TAP_POLL_MS = ${contract.oneTapPollIntervalMs}`,
        'Truecaller poll interval': `TRUECALLER_POLL_INTERVAL_MS = ${contract.truecaller.TRUECALLER_POLL_INTERVAL_MS}`,
        'Truecaller poll duration': `TRUECALLER_POLL_DURATION_MS = ${contract.truecaller.TRUECALLER_POLL_DURATION_MS}`,
        'Truecaller message type': contract.truecaller.TRUECALLER_POST_MESSAGE_TYPE,
        'Enterprise action': `action: '${contract.captcha.enterpriseAction}'`,
        ...Object.fromEntries(contract.captcha.scriptUrls.map((url) => [`captcha script ${url}`, url])),
        ...Object.fromEntries(Object.entries(contract.retryChannelCodes).map(([value, name]) => [`retry channel ${value}`, `${value}: '${name}'`])),
        ...Object.fromEntries(contract.messageSentinels.filter((v) => !v.includes(':')).map((v) => [`message "${v}"`, `'${v}'`])),
    };
    Object.entries(expectInCore).forEach(([label, needle]) => {
        if (!core.includes(needle)) {
            problem(`templates/msg91-otp-core.js: ${label} differs from production (expected to find ${JSON.stringify(needle)})`);
        }
    });
    if (contract.captcha.types.join() !== '1,2,3') {
        problem(`production now handles captcha types ${contract.captcha.types.join(', ')}; update the core template, captcha.md and dynamic-config.md`);
    }
    if (contract.truecaller.TRUECALLER_EMBED_POLL_DURATION_MS !== contract.truecaller.TRUECALLER_POLL_DURATION_MS) {
        problem('production now uses a different Truecaller poll duration for third-party hosts; update the core template and truecaller.md');
    }

    // 7. Published URLs: SKILL.md and the scripts use exactly the canonical ones
    if (!skill.includes(CONTRACT_URL)) {
        problem(`SKILL.md: Step 0 must fetch ${CONTRACT_URL} (see tools/sync/paths.mjs)`);
    }
    ['scripts/check-version.mjs', 'scripts/check-version.sh', 'scripts/write-marker.mjs', 'SKILL.md'].forEach((relative) => {
        if (!read(relative).includes(VERSION_URL)) {
            problem(`${relative}: must use ${VERSION_URL}`);
        }
    });
    ['SKILL.md', 'scripts/check-version.mjs', 'scripts/write-marker.mjs'].forEach((relative) => {
        if (!read(relative).includes(MARKER_FILE)) {
            problem(`${relative}: must use the marker file ${MARKER_FILE}`);
        }
    });

    // 8. version.json has the shape the MSG91 panel reads, and CHANGELOG.md has the same releases
    problems.push(...validateVersionFile(JSON.parse(read('version.json')), read('CHANGELOG.md')));

    return problems;
}

const SEMVER = /^\d+\.\d+\.\d+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validateVersionFile(doc, changelog) {
    const problems = [];
    const problem = (message) => problems.push(`version.json: ${message}`);
    const expected = { skill: SKILL_NAME, widget: WIDGET, skill_url: SKILL_URL, instructions_url: INSTRUCTIONS_URL, release_notes_url: RELEASE_NOTES_URL };
    Object.entries(expected).forEach(([key, value]) => {
        if (doc[key] !== value) {
            problem(`"${key}" must be ${JSON.stringify(value)}`);
        }
    });
    const keys = ['skill', 'widget', 'version', 'released', 'summary', 'skill_url', 'instructions_url', 'release_notes_url', 'releases'];
    if (Object.keys(doc).join() !== keys.join()) {
        problem(`top-level keys must be exactly: ${keys.join(', ')}`);
    }
    if (!Array.isArray(doc.releases) || !doc.releases.length) {
        problem('"releases" must be a non-empty array');
        return problems;
    }
    const releaseKeys = ['version', 'released', 'summary', 'changes', 'affects_existing', 'update_required', 'update_steps'];
    doc.releases.forEach((release, index) => {
        const label = `releases[${index}]`;
        if (Object.keys(release).join() !== releaseKeys.join()) {
            problem(`${label}: keys must be exactly: ${releaseKeys.join(', ')}`);
            return;
        }
        if (!SEMVER.test(release.version)) problem(`${label}: "version" must be semver`);
        if (!DATE.test(release.released)) problem(`${label}: "released" must be YYYY-MM-DD`);
        if (typeof release.summary !== 'string' || !release.summary) problem(`${label}: "summary" is required`);
        if (/^DRAFT/i.test(release.summary || '')) problem(`${label}: the summary is still a draft; rewrite it before merging`);
        if (!Array.isArray(release.changes) || !release.changes.length) problem(`${label}: "changes" must list at least one change`);
        if (typeof release.affects_existing !== 'boolean' || typeof release.update_required !== 'boolean') problem(`${label}: the two flags must be booleans`);
        if (release.update_required && !release.affects_existing) problem(`${label}: update_required implies affects_existing`);
        if (!Array.isArray(release.update_steps) || (release.affects_existing && !release.update_steps.length)) problem(`${label}: a release that affects existing widgets needs update_steps`);
        if (!changelog.includes(`## ${release.version} (${release.released})`)) problems.push(`CHANGELOG.md: no entry "## ${release.version} (${release.released})"`);
    });
    const asNumbers = (version) => version.split('.').map(Number);
    for (let i = 1; i < doc.releases.length; i += 1) {
        const [newer, older] = [asNumbers(doc.releases[i - 1].version), asNumbers(doc.releases[i].version)];
        const order = newer.findIndex((part, k) => part !== older[k]);
        if (order === -1 || newer[order] < older[order]) {
            problem('"releases" must be newest first with no duplicate versions');
        }
    }
    const latest = doc.releases[0];
    ['version', 'released', 'summary'].forEach((key) => {
        if (doc[key] !== latest[key]) {
            problem(`top-level "${key}" must equal releases[0].${key}`);
        }
    });
    return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
    const sourceRoot = resolveSourceRoot();
    if (!sourceRoot) {
        console.log('No widget source checkout found: the copies of what the source publishes were not checked for freshness.');
    }
    const problems = validateSkill(SKILL_ROOT, sourceRoot);
    if (problems.length) {
        console.error(`Skill validation failed (${problems.length} problem${problems.length === 1 ? '' : 's'}):`);
        problems.forEach((message) => console.error(`  - ${message}`));
        process.exit(1);
    }
    console.log('Skill validation passed.');
}
