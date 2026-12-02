#!/usr/bin/env node
// Records in the user's project which version of this skill generated its OTP integration, so a
// later session can tell what changed since (scripts/check-version.mjs). No dependencies.
//
//   node scripts/write-marker.mjs --project <dir> --integration <file in the project> [--integration <file> ...]
//
// --integration is each file of the integration layer this skill added (for example the copy of
// msg91-otp-core.js). Its checksum is stored so an update can tell whether the user changed it.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MARKER = '.msg91/otp-widget.json';
// Published by the widget's production deployment, next to otp-provider.js.
const VERSION_URL = 'https://verify.msg91.com/skill/version.json';
const CHECK_SCRIPT_URL = 'https://verify.msg91.com/skill/check-version.mjs';
const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function options(name) {
    return process.argv.flatMap((arg, index) => (arg === name ? [process.argv[index + 1]] : [])).filter(Boolean);
}

const projectDir = path.resolve(options('--project')[0] || '.');
const files = options('--integration');
if (!files.length) {
    console.error('Pass at least one --integration <file> (the integration file added to the project).');
    process.exit(2);
}
const missing = files.filter((file) => !existsSync(path.resolve(projectDir, file)));
if (missing.length) {
    console.error(`Not found in ${projectDir}: ${missing.join(', ')}`);
    process.exit(2);
}

const version = JSON.parse(readFileSync(path.join(skillRoot, 'version.json'), 'utf8'));
const contract = JSON.parse(readFileSync(path.join(skillRoot, 'references/generated/contract.json'), 'utf8'));
const markerPath = path.join(projectDir, MARKER);
const previous = existsSync(markerPath) ? JSON.parse(readFileSync(markerPath, 'utf8')) : null;
const today = new Date().toISOString().slice(0, 10);

const marker = {
    skill: version.skill,
    widget: version.widget,
    version: version.version,
    generated: previous?.generated || today,
    ...(previous ? { updated: today, previousVersion: previous.version } : {}),
    contractHash: contract.source.sourceHash,
    versionUrl: VERSION_URL,
    releaseNotesUrl: version.release_notes_url,
    integration: files.map((file) => {
        const relative = path.relative(projectDir, path.resolve(projectDir, file)).split(path.sep).join('/');
        return { path: relative, sha256: createHash('sha256').update(readFileSync(path.resolve(projectDir, file))).digest('hex') };
    }),
    check: `curl -fsSL ${CHECK_SCRIPT_URL} -o check-version.mjs && node check-version.mjs`,
};

mkdirSync(path.dirname(markerPath), { recursive: true });
writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`);
console.log(`${previous ? 'Updated' : 'Wrote'} ${MARKER}: ${marker.skill} ${marker.version}, contract ${marker.contractHash}.`);
console.log('Commit this file with the project. It holds no widget id, token or other credential.');
