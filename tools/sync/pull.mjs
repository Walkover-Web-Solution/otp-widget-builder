#!/usr/bin/env node
// Brings this repository in step with what the widget source publishes: copies version.json,
// CHANGELOG.txt, contract.json and check-version.js from the source's published folder and renders
// the readable references from the contract. Those files are never edited here.
//   node tools/sync/pull.mjs --source <dir>          update the copies
//   node tools/sync/pull.mjs --source <dir> --check  exit 1 if a copy is out of date
// Without --source it uses $OTP_WIDGET_SOURCE, then ../OTP-widget-web.

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { GENERATED_DIR, PULLED_FILES, SKILL_ROOT, SOURCE_BRANCH, SOURCE_PUBLISHED_DIR, SOURCE_REPOSITORY, resolveSourceRoot } from './paths.mjs';
import { renderApiContract, renderWidgetProcessFields } from './render.mjs';

// Every file this script owns, with the content it should have.
export function expectedFiles(sourceRoot) {
    const files = {};
    Object.entries(PULLED_FILES).forEach(([name, target]) => {
        const source = path.join(sourceRoot, SOURCE_PUBLISHED_DIR, name);
        if (!existsSync(source)) {
            throw new Error(`the widget source does not publish ${SOURCE_PUBLISHED_DIR}/${name}`);
        }
        files[target] = readFileSync(source, 'utf8');
    });
    const contract = JSON.parse(files[`${GENERATED_DIR}/contract.json`]);
    files[`${GENERATED_DIR}/api-contract.md`] = renderApiContract(contract);
    files[`${GENERATED_DIR}/widget-process-fields.md`] = renderWidgetProcessFields(contract);
    return files;
}

export function outOfDate(skillRoot, sourceRoot) {
    return Object.entries(expectedFiles(sourceRoot))
        .filter(([target, content]) => !existsSync(path.join(skillRoot, target)) || readFileSync(path.join(skillRoot, target), 'utf8') !== content)
        .map(([target]) => target);
}

export function pull(skillRoot, sourceRoot) {
    const changed = outOfDate(skillRoot, sourceRoot);
    const files = expectedFiles(sourceRoot);
    changed.forEach((target) => {
        mkdirSync(path.dirname(path.join(skillRoot, target)), { recursive: true });
        writeFileSync(path.join(skillRoot, target), files[target]);
    });
    return changed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
    try {
        const sourceRoot = resolveSourceRoot();
        if (!sourceRoot) {
            throw new Error(`no checkout of ${SOURCE_REPOSITORY}@${SOURCE_BRANCH} with ${SOURCE_PUBLISHED_DIR}/ found. Pass --source <dir> or set OTP_WIDGET_SOURCE.`);
        }
        if (process.argv.includes('--check')) {
            const stale = outOfDate(SKILL_ROOT, sourceRoot);
            if (stale.length) {
                console.error(`Out of date with what the widget source publishes (${sourceRoot}):`);
                stale.forEach((file) => console.error(`  - ${file}`));
                console.error('Run "npm run skill:sync".');
                process.exit(1);
            }
            console.log('In step with what the widget source publishes.');
        } else {
            const changed = pull(SKILL_ROOT, sourceRoot);
            console.log(changed.length ? `updated:\n${changed.map((file) => `  - ${file}`).join('\n')}` : 'Already in step. Nothing changed.');
        }
    } catch (error) {
        console.error(`Sync failed: ${error.message}`);
        process.exit(1);
    }
}
