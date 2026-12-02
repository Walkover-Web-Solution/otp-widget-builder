#!/usr/bin/env node
// Tells whether a project's OTP integration was generated with an older version, and what changed
// since. Published with the widget at https://verify.msg91.com/skill/check-version.js.
// No dependencies. Needs Node 18+ (for fetch). It is published as .js because the widget's hosting
// does not serve .mjs files; save it as .mjs so Node runs it as an ES module.
//
// Get it and run it from the project folder:
//   curl -fsSL https://verify.msg91.com/skill/check-version.js -o check-version.mjs
//   node check-version.mjs                     reads .msg91/otp-widget.json in the current folder
//   node check-version.mjs --project <dir>     ...in another project folder
//   node check-version.mjs --from 2.0.0        no marker file: compare from this version
//   node check-version.mjs --json              machine-readable output
//   node check-version.mjs --url <url|file>    another environment's version file:
//                                              <folder of its otp-provider.js>/skill/version.json
//
// It makes one plain GET request for the version file. It sends nothing about the project: no
// widget id, no token, no project data.
//
// Exit code: 0 up to date, 10 newer version available, 20 an update is required, 2 could not check.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

// Published by the production widget deployment, next to otp-provider.js.
const DEFAULT_URL = 'https://verify.msg91.com/skill/version.json';
const DEFAULT_MARKER = '.msg91/otp-widget.json';

function option(name) {
    const index = process.argv.indexOf(name);
    return index === -1 ? null : process.argv[index + 1];
}

function parseVersion(text) {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(text || '').trim());
    return match ? match.slice(1).map(Number) : null;
}

function compare(a, b) {
    const [x, y] = [parseVersion(a), parseVersion(b)];
    for (let i = 0; i < 3; i += 1) {
        if (x[i] !== y[i]) {
            return x[i] > y[i] ? 1 : -1;
        }
    }
    return 0;
}

async function loadVersionFile(location) {
    if (/^https?:\/\//.test(location)) {
        const response = await fetch(location, { headers: { Accept: 'application/json' }, credentials: 'omit' });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status} from ${location}`);
        }
        return response.json();
    }
    return JSON.parse(readFileSync(location, 'utf8'));
}

function integrationStatus(marker, projectDir) {
    return (marker?.integration || []).map((entry) => {
        const file = path.join(projectDir, entry.path);
        if (!existsSync(file)) {
            return { path: entry.path, state: 'missing' };
        }
        const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
        return { path: entry.path, state: sha256 === entry.sha256 ? 'unchanged' : 'modified' };
    });
}

function fail(message, asJson) {
    if (asJson) {
        console.log(JSON.stringify({ status: 'check-failed', message }, null, 2));
    } else {
        console.error(`Could not check for a newer version: ${message}`);
        console.error('This does not mean the project is up to date.');
    }
    process.exit(2);
}

async function main() {
    const asJson = process.argv.includes('--json');
    const projectDir = path.resolve(option('--project') || '.');
    const markerPath = path.resolve(projectDir, option('--marker') || DEFAULT_MARKER);
    let marker = null;
    if (existsSync(markerPath)) {
        try {
            marker = JSON.parse(readFileSync(markerPath, 'utf8'));
        } catch (error) {
            fail(`${markerPath} is not valid JSON (${error.message})`, asJson);
        }
    }
    const from = option('--from') || marker?.version;
    const versionUrl = option('--url') || marker?.versionUrl || DEFAULT_URL;
    if (!parseVersion(from)) {
        fail(
            marker
                ? `${markerPath} has no valid "version"`
                : `no marker file at ${markerPath}. Pass --from <version> if you know which skill version generated this project.`,
            asJson
        );
    }

    let published;
    try {
        published = await loadVersionFile(versionUrl);
    } catch (error) {
        fail(error.message, asJson);
    }
    if (!parseVersion(published?.version) || !Array.isArray(published.releases)) {
        fail('the published version.json does not have the expected shape', asJson);
    }

    const newer = published.releases
        .filter((release) => parseVersion(release.version) && compare(release.version, from) > 0)
        .sort((a, b) => compare(b.version, a.version));
    const required = newer.filter((release) => release.update_required);
    const affecting = newer.filter((release) => release.affects_existing);
    const integration = integrationStatus(marker, projectDir);
    const status = required.length ? 'update-required' : newer.length ? 'newer-available' : 'up-to-date';
    const result = {
        status,
        skill: published.skill,
        projectVersion: from,
        latestVersion: published.version,
        releaseNotes: published.release_notes_url,
        newerReleases: newer,
        affectExisting: affecting.map((release) => release.version),
        updateRequired: required.map((release) => release.version),
        integration,
    };

    if (asJson) {
        console.log(JSON.stringify(result, null, 2));
    } else {
        console.log(`${published.skill}: this project was generated with ${from}; the latest version is ${published.version}.`);
        if (!newer.length) {
            console.log(compare(from, published.version) > 0
                ? 'The project is marked with a version newer than the published one. Nothing to do.'
                : 'Up to date. Nothing to do.');
        } else {
            console.log(`${newer.length} newer release${newer.length === 1 ? '' : 's'}: ${affecting.length} affect${affecting.length === 1 ? 's' : ''} widgets generated earlier, ${required.length} must be applied for the widget to keep working.`);
            newer.forEach((release) => {
                const tag = release.update_required ? 'UPDATE REQUIRED' : release.affects_existing ? 'affects existing widgets' : 'no effect on existing widgets';
                console.log(`\n${release.version} (${release.released}) [${tag}]\n  ${release.summary}`);
                (release.changes || []).forEach((change) => console.log(`  - ${change}`));
                if (release.affects_existing && (release.update_steps || []).length) {
                    console.log('  To update:');
                    release.update_steps.forEach((step, index) => console.log(`    ${index + 1}. ${step}`));
                }
            });
            console.log(`\nRelease notes: ${published.release_notes_url}`);
        }
        integration.forEach((entry) => {
            if (entry.state === 'modified') {
                console.log(`\nNote: ${entry.path} was changed in this project after it was generated. Do not overwrite it: compare it with the new version and merge.`);
            } else if (entry.state === 'missing') {
                console.log(`\nNote: ${entry.path} is listed in the marker but no longer exists in the project.`);
            }
        });
    }
    process.exit(required.length ? 20 : newer.length ? 10 : 0);
}

main();
