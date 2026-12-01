#!/usr/bin/env node
// Regenerates references/generated/ from a checkout of the widget source (core-js/src).
//   node tools/sync/generate.mjs --source <dir>          write the files
//   node tools/sync/generate.mjs --source <dir> --check  exit 1 if a file on disk is out of date
// Without --source it uses $OTP_WIDGET_SOURCE, then ../OTP-widget-web.
// Only files in references/generated/ are written. Hand-written skill files are never touched.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { extractContract, readSources } from './extract.mjs';
import { GENERATED_DIR, GENERATED_FILES, SKILL_ROOT, SOURCE_BRANCH, SOURCE_REPOSITORY, resolveSourceRoot } from './paths.mjs';
import { renderApiContract, renderContractJson, renderWidgetProcessFields } from './render.mjs';

export function buildGeneratedFiles(sourceRoot) {
    const contract = extractContract(readSources(sourceRoot));
    const files = {
        'contract.json': renderContractJson(contract),
        'api-contract.md': renderApiContract(contract),
        'widget-process-fields.md': renderWidgetProcessFields(contract),
    };
    if (Object.keys(files).sort().join() !== [...GENERATED_FILES].sort().join()) {
        throw new Error('generate.mjs and GENERATED_FILES in paths.mjs disagree');
    }
    return { contract, files };
}

export function staleFiles(skillRoot, sourceRoot) {
    const { files } = buildGeneratedFiles(sourceRoot);
    return Object.entries(files)
        .filter(([name, content]) => {
            const target = path.join(skillRoot, GENERATED_DIR, name);
            return !existsSync(target) || readFileSync(target, 'utf8') !== content;
        })
        .map(([name]) => `${GENERATED_DIR}/${name}`);
}

export function writeGeneratedFiles(skillRoot, sourceRoot) {
    const { contract, files } = buildGeneratedFiles(sourceRoot);
    mkdirSync(path.join(skillRoot, GENERATED_DIR), { recursive: true });
    Object.entries(files).forEach(([name, content]) => writeFileSync(path.join(skillRoot, GENERATED_DIR, name), content));
    return contract;
}

function main() {
    try {
        const sourceRoot = resolveSourceRoot();
        if (!sourceRoot) {
            throw new Error(`no checkout of ${SOURCE_REPOSITORY}@${SOURCE_BRANCH} found. Pass --source <dir> or set OTP_WIDGET_SOURCE.`);
        }
        if (process.argv.includes('--check')) {
            const stale = staleFiles(SKILL_ROOT, sourceRoot);
            if (stale.length) {
                console.error(`Generated references are out of date with ${sourceRoot}:`);
                stale.forEach((file) => console.error(`  - ${file}`));
                console.error('Run "npm run skill:sync" and cut a release (tools/release.mjs --from-sync).');
                process.exit(1);
            }
            console.log('Generated references are up to date with the source.');
            return;
        }
        const contract = writeGeneratedFiles(SKILL_ROOT, sourceRoot);
        GENERATED_FILES.forEach((name) => console.log(`wrote ${GENERATED_DIR}/${name}`));
        console.log(`contract hash ${contract.source.sourceHash}`);
    } catch (error) {
        console.error(`Skill sync failed: ${error.message}`);
        process.exit(1);
    }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    main();
}
