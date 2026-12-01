#!/usr/bin/env node
// Copies this repository's version.json into a checkout of the widget source, where the widget's
// own deployment publishes it next to otp-provider.js (<script folder>/skill/version.json).
// version.json is authored only here; the copy in the source is never edited by hand.
//
//   node tools/publish-version.mjs --source <dir>          write the copy (then open a pull request in the source)
//   node tools/publish-version.mjs --source <dir> --check  exit 1 if the copy is missing or different

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SKILL_ROOT, SOURCE_REPOSITORY, SOURCE_VERSION_FILE, resolveSourceRoot } from './sync/paths.mjs';

// 'same' | 'missing' | 'different'
export function compareDeployedCopy(skillRoot, sourceRoot) {
    const target = path.join(sourceRoot, SOURCE_VERSION_FILE);
    if (!existsSync(target)) {
        return 'missing';
    }
    return readFileSync(target, 'utf8') === readFileSync(path.join(skillRoot, 'version.json'), 'utf8') ? 'same' : 'different';
}

export function writeDeployedCopy(skillRoot, sourceRoot) {
    const target = path.join(sourceRoot, SOURCE_VERSION_FILE);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(path.join(skillRoot, 'version.json'), 'utf8'));
    return target;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    const sourceRoot = resolveSourceRoot();
    if (!sourceRoot) {
        console.error(`No checkout of ${SOURCE_REPOSITORY} found. Pass --source <dir> or set OTP_WIDGET_SOURCE.`);
        process.exit(1);
    }
    const state = compareDeployedCopy(SKILL_ROOT, sourceRoot);
    if (process.argv.includes('--check')) {
        if (state !== 'same') {
            console.error(`${SOURCE_VERSION_FILE} in ${sourceRoot} is ${state}. The deployed version file does not match this repository.`);
            console.error('Run this script without --check and open a pull request in the widget source.');
            process.exit(1);
        }
        console.log('The copy in the widget source matches version.json.');
    } else if (state === 'same') {
        console.log('Nothing to do: the copy in the widget source already matches version.json.');
    } else {
        console.log(`Wrote ${writeDeployedCopy(SKILL_ROOT, sourceRoot)}`);
        console.log('Commit it on a branch of the widget source and open a pull request. It is published when that deploys.');
    }
}
