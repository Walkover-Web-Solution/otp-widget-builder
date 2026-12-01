#!/usr/bin/env node
// Cuts a release of the skill: adds an entry to version.json and CHANGELOG.md. No dependencies.
//
// By hand, after changing instructions, scripts or the integration module:
//   node tools/release.mjs --bump <patch|minor|major> --summary "..." --change "..." [--change "..."]
//        [--affects-existing] [--update-required] [--step "..."] [--date YYYY-MM-DD]
//
// After a sync from the widget source changed the generated contract:
//   node tools/release.mjs --from-sync --old <contract.json from before the sync> [--date YYYY-MM-DD]
//   It compares the two contracts, drafts the entry, and exits 3 without writing when nothing changed.
//   The draft is for a person to review: wording, and the two flags.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { GENERATED_DIR, SKILL_ROOT } from './sync/paths.mjs';

const DEFAULT_STEPS = [
    'Run scripts/check-version.mjs in the project to see this release.',
    'Replace the project\'s copy of templates/msg91-otp-core.js with the new one. If check-version says the copy was modified, compare and merge instead of overwriting.',
    'Leave UI code and your own wrapper code as they are, then run the project\'s integration tests.',
    'Run scripts/write-marker.mjs again to record the new version.',
];

const names = (list) => list.map((item) => `\`${item}\``).join(', ');
const diffList = (before = [], after = []) => ({
    added: after.filter((item) => !before.includes(item)),
    removed: before.filter((item) => !after.includes(item)),
});

// What changed between two generated contracts, in the terms a widget owner cares about.
export function contractChanges(before, after) {
    const changes = [];
    let breaking = false;
    let additive = false;
    const endpointId = (endpoint) => `${endpoint.method} ${endpoint.path}`;
    const oldEndpoints = new Map(before.endpoints.map((endpoint) => [endpoint.key, endpoint]));
    const newEndpoints = new Map(after.endpoints.map((endpoint) => [endpoint.key, endpoint]));

    newEndpoints.forEach((endpoint, key) => {
        const old = oldEndpoints.get(key);
        if (!old) {
            changes.push(`New API call: ${endpointId(endpoint)}.`);
            additive = true;
            return;
        }
        if (endpointId(old) !== endpointId(endpoint)) {
            changes.push(`API call changed: ${endpointId(old)} is now ${endpointId(endpoint)}.`);
            breaking = true;
        }
        [['body', 'body field', true], ['query', 'query parameter', true], ['optionalBody', 'optional body field', false],
            ['optionalQuery', 'optional query parameter', false], ['responseFieldsRead', 'response field read', false],
        ].forEach(([field, label, isRequired]) => {
            const { added, removed } = diffList(old[field], endpoint[field]);
            if (added.length) {
                changes.push(`${endpointId(endpoint)}: new ${label}${added.length > 1 ? 's' : ''} ${names(added)}.`);
                if (isRequired) breaking = true; else additive = true;
            }
            if (removed.length) {
                changes.push(`${endpointId(endpoint)}: ${label}${removed.length > 1 ? 's' : ''} ${names(removed)} no longer used.`);
                if (isRequired) breaking = true; else additive = true;
            }
        });
    });
    oldEndpoints.forEach((endpoint, key) => {
        if (!newEndpoints.has(key)) {
            changes.push(`API call removed: ${endpointId(endpoint)}.`);
            breaking = true;
        }
    });

    const fields = diffList(before.widgetProcessFields.map((f) => f.path), after.widgetProcessFields.map((f) => f.path));
    if (fields.added.length) {
        changes.push(`getWidgetProcess: production now reads ${names(fields.added)}.`);
        additive = true;
    }
    if (fields.removed.length) {
        changes.push(`getWidgetProcess: production no longer reads ${names(fields.removed)}.`);
        additive = true;
    }

    if (JSON.stringify(before.transport) !== JSON.stringify(after.transport)) {
        const keys = Object.keys({ ...before.transport, ...after.transport })
            .filter((key) => JSON.stringify(before.transport[key]) !== JSON.stringify(after.transport[key]));
        changes.push(`Transport changed: ${names(keys)}.`);
        if (keys.some((key) => ['headers', 'credentials', 'fallbackApiUrl', 'fallbackCondition'].includes(key))) breaking = true; else additive = true;
    }
    const constantKeys = ['defaults', 'oneTapPollIntervalMs', 'verifyLimitCode', 'messageSentinels', 'retryChannelCodes', 'retryProcessVia', 'captcha', 'truecaller', 'initOptions'];
    const changedConstants = constantKeys.filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
    if (changedConstants.length) {
        changes.push(`Values the client compares against changed: ${names(changedConstants)}.`);
        if (changedConstants.some((key) => ['verifyLimitCode', 'messageSentinels', 'retryChannelCodes', 'retryProcessVia', 'captcha', 'truecaller'].includes(key))) {
            breaking = true;
        }
    }
    return { changes, breaking, additive };
}

export function bumpVersion(version, bump) {
    const [major, minor, patch] = version.split('.').map(Number);
    if (bump === 'major') return `${major + 1}.0.0`;
    if (bump === 'minor') return `${major}.${minor + 1}.0`;
    if (bump === 'patch') return `${major}.${minor}.${patch + 1}`;
    throw new Error('--bump must be patch, minor or major');
}

export function draftFromSync(before, after) {
    const { changes, breaking, additive } = contractChanges(before, after);
    if (!changes.length) {
        return null;
    }
    return {
        bump: breaking || additive ? 'minor' : 'patch',
        summary: `DRAFT, review before merging: production widget API contract changed (${after.source.sourceHash}).`,
        changes,
        affects_existing: true,
        update_required: breaking,
        update_steps: DEFAULT_STEPS,
    };
}

export function changelogEntry(release) {
    const lines = [`## ${release.version} (${release.released})`, '', release.summary, ''];
    release.changes.forEach((change) => lines.push(`- ${change}`));
    lines.push('', `Affects widgets generated earlier: ${release.affects_existing ? 'yes' : 'no'}. Update required for them to keep working: ${release.update_required ? 'yes' : 'no'}.`);
    if (release.update_steps.length) {
        lines.push('', 'To update an existing project:', '');
        release.update_steps.forEach((step, index) => lines.push(`${index + 1}. ${step}`));
    }
    return `${lines.join('\n')}\n`;
}

// Adds the release to version.json and CHANGELOG.md in skillRoot. Returns the release.
export function applyRelease(skillRoot, entry, date) {
    const versionPath = path.join(skillRoot, 'version.json');
    const changelogPath = path.join(skillRoot, 'CHANGELOG.md');
    const doc = JSON.parse(readFileSync(versionPath, 'utf8'));
    const release = {
        version: bumpVersion(doc.version, entry.bump),
        released: date,
        summary: entry.summary,
        changes: entry.changes,
        affects_existing: Boolean(entry.affects_existing),
        update_required: Boolean(entry.update_required),
        update_steps: entry.affects_existing ? entry.update_steps : [],
    };
    Object.assign(doc, { version: release.version, released: release.released, summary: release.summary });
    doc.releases = [release, ...doc.releases];
    writeFileSync(versionPath, `${JSON.stringify(doc, null, 2)}\n`);

    const changelog = readFileSync(changelogPath, 'utf8');
    const firstEntry = changelog.indexOf('\n## ');
    const head = firstEntry === -1 ? `${changelog.trimEnd()}\n` : changelog.slice(0, firstEntry + 1);
    const rest = firstEntry === -1 ? '' : changelog.slice(firstEntry + 1);
    writeFileSync(changelogPath, `${head}\n${changelogEntry(release)}\n${rest}`.replace(/\n{3,}/g, '\n\n'));
    return release;
}

function main() {
    const args = process.argv.slice(2);
    const one = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
    const many = (name) => args.flatMap((arg, index) => (arg === name ? [args[index + 1]] : [])).filter(Boolean);
    const date = one('--date') || new Date().toISOString().slice(0, 10);
    let entry;
    if (args.includes('--from-sync')) {
        const oldPath = one('--old');
        if (!oldPath) {
            throw new Error('--from-sync needs --old <contract.json from before the sync>');
        }
        entry = draftFromSync(
            JSON.parse(readFileSync(oldPath, 'utf8')),
            JSON.parse(readFileSync(path.join(SKILL_ROOT, GENERATED_DIR, 'contract.json'), 'utf8'))
        );
        if (!entry) {
            console.log('The contract did not change in a way that matters to generated widgets. No release.');
            process.exit(3);
        }
    } else {
        entry = {
            bump: one('--bump'),
            summary: one('--summary'),
            changes: many('--change'),
            affects_existing: args.includes('--affects-existing') || args.includes('--update-required'),
            update_required: args.includes('--update-required'),
            update_steps: many('--step').length ? many('--step') : DEFAULT_STEPS,
        };
        if (!entry.bump || !entry.summary || !entry.changes.length) {
            throw new Error('need --bump, --summary and at least one --change');
        }
    }
    const release = applyRelease(SKILL_ROOT, entry, date);
    console.log(`Release ${release.version} written to version.json and CHANGELOG.md.`);
    console.log(`affects_existing=${release.affects_existing} update_required=${release.update_required}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        main();
    } catch (error) {
        console.error(`Release failed: ${error.message}`);
        process.exit(1);
    }
}
