// Tests for what this repository does with versions: it holds copies of what the widget source
// publishes, pulls them, and writes the marker into generated projects. Cutting releases and
// detecting changes are tested in the widget source. No network.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { outOfDate, pull } from '../sync/pull.mjs';
import {
    CHECK_SCRIPT_URL, CONTRACT_URL, GENERATED_DIR, MARKER_FILE, PULLED_FILES, RELEASE_NOTES_URL, SKILL_ROOT, SOURCE_PUBLISHED_DIR, VERSION_URL,
} from '../sync/paths.mjs';
import { validateSkill, validateVersionFile } from '../validate.mjs';

const read = (file) => readFileSync(path.join(SKILL_ROOT, file), 'utf8');
const versionDoc = () => JSON.parse(read('version.json'));
const contract = () => JSON.parse(read(`${GENERATED_DIR}/contract.json`));
// Nothing here assumes a particular current version: the tests must pass after every release.
const bump = (version) => { const [a, b] = version.split('.').map(Number); return `${a}.${b + 1}.0`; };
const NEXT = bump(versionDoc().version);
const tmp = (name) => mkdtempSync(path.join(os.tmpdir(), `otp-${name}-`));
const run = (script, args) => spawnSync(process.execPath, [path.join(SKILL_ROOT, 'scripts', script), ...args], { encoding: 'utf8' });
const SKILL_ITEMS = ['SKILL.md', 'README.md', 'LICENSE', 'CHANGELOG.md', 'version.json', 'references', 'templates', 'scripts', 'plugins', '.claude-plugin'];

function skillCopy() {
    const dir = tmp('skill');
    SKILL_ITEMS.forEach((item) => cpSync(path.join(SKILL_ROOT, item), path.join(dir, item), { recursive: true }));
    return dir;
}
// A stand-in for a checkout of the widget source: just the folder it publishes.
function sourceCopy(change = () => {}) {
    const dir = tmp('source');
    mkdirSync(path.join(dir, SOURCE_PUBLISHED_DIR), { recursive: true });
    Object.entries(PULLED_FILES).forEach(([name, target]) => writeFileSync(path.join(dir, SOURCE_PUBLISHED_DIR, name), read(target)));
    change(path.join(dir, SOURCE_PUBLISHED_DIR));
    return dir;
}
const editJson = (file, change) => {
    const doc = JSON.parse(readFileSync(file, 'utf8'));
    change(doc);
    writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
};

test('the URLs are the ones the widget deployment publishes', () => {
    assert.equal(VERSION_URL, 'https://verify.msg91.com/skill/version.json');
    assert.equal(RELEASE_NOTES_URL, 'https://verify.msg91.com/skill/CHANGELOG.txt');
    assert.equal(CONTRACT_URL, 'https://verify.msg91.com/skill/contract.json');
    assert.equal(CHECK_SCRIPT_URL, 'https://verify.msg91.com/skill/check-version.js');
    [VERSION_URL, RELEASE_NOTES_URL, CONTRACT_URL, CHECK_SCRIPT_URL].forEach((url) => assert.ok(read('SKILL.md').includes(url), `SKILL.md names ${url}`));
    assert.doesNotMatch(read('SKILL.md') + read('scripts/check-version.mjs'), /raw\.githubusercontent\.com\/[^\s]*version\.json/, 'no version file read from GitHub');
});

test('the bundled copy of version.json has the shape the dashboard reads', () => {
    const doc = versionDoc();
    assert.deepEqual(validateVersionFile(doc, read('CHANGELOG.md')), []);
    assert.equal(doc.skill, 'otp-widget-builder');
    assert.equal(doc.widget, 'otp');
    assert.equal(doc.release_notes_url, RELEASE_NOTES_URL);
});

test('pull: copies what the source publishes, renders the references, and touches nothing else', () => {
    const skill = skillCopy();
    const source = sourceCopy((published) => {
        editJson(path.join(published, 'contract.json'), (c) => { c.endpoints.find((e) => e.path === '/widget/verifyOtp').optionalBody.push('deviceId'); });
        editJson(path.join(published, 'version.json'), (v) => {
            v.releases.unshift({ version: NEXT, released: '2099-01-10', summary: 'Verify may carry a device id.', changes: ['Optional deviceId.'], affects_existing: true, update_required: false, update_steps: ['Replace the integration file.'] });
            Object.assign(v, { version: NEXT, released: '2099-01-10', summary: 'Verify may carry a device id.' });
        });
        writeFileSync(path.join(published, 'CHANGELOG.txt'), `${read('CHANGELOG.md')}\n## ${NEXT} (2099-01-10)\n\nVerify may carry a device id.\n`);
    });
    try {
        assert.deepEqual(outOfDate(SKILL_ROOT, sourceCopy()), [], 'identical source: nothing to do');
        const before = readFileSync(path.join(skill, 'SKILL.md'), 'utf8');
        assert.deepEqual(outOfDate(skill, source).sort(), ['CHANGELOG.md', `${GENERATED_DIR}/api-contract.md`, `${GENERATED_DIR}/contract.json`, 'version.json']);
        assert.deepEqual(pull(skill, source).length, 4);
        assert.deepEqual(outOfDate(skill, source), []);
        assert.equal(JSON.parse(readFileSync(path.join(skill, 'version.json'), 'utf8')).version, NEXT);
        assert.match(readFileSync(path.join(skill, GENERATED_DIR, 'api-contract.md'), 'utf8'), /only when present: `deviceId`/);
        assert.equal(readFileSync(path.join(skill, 'SKILL.md'), 'utf8'), before, 'hand-written files untouched');
        assert.deepEqual(validateSkill(skill, source), [], 'an optional addition needs no change here');
    } finally {
        rmSync(skill, { recursive: true, force: true });
        rmSync(source, { recursive: true, force: true });
    }
});

test('after a pull, the validator names what the hand-written side must catch up with', () => {
    const skill = skillCopy();
    const source = sourceCopy((published) => editJson(path.join(published, 'contract.json'), (c) => {
        c.endpoints.push({ ...c.endpoints[2], key: 'checkSession', serviceMethod: 'checkSession', path: '/widget/checkVerifiedSession' });
        c.widgetProcessFields.push({ path: 'autoSubmit', readIn: ['core/OTPWidget.js'] });
        c.truecaller.TRUECALLER_POLL_INTERVAL_MS = 2000;
    }));
    try {
        assert.ok(validateSkill(skill, source).some((p) => p.startsWith('out of date with the widget source')));
        pull(skill, source);
        assert.deepEqual(validateSkill(skill, source).sort(), [
            'dynamic-config.md: production reads "autoSubmit" but the field map does not describe it',
            'templates/msg91-otp-core.js: Truecaller poll interval differs from production (expected to find "TRUECALLER_POLL_INTERVAL_MS = 2000")',
            'templates/msg91-otp-core.js: does not implement POST /widget/checkVerifiedSession; production added or renamed it',
        ]);
    } finally {
        rmSync(skill, { recursive: true, force: true });
        rmSync(source, { recursive: true, force: true });
    }
});

test('the validator rejects invented endpoints, fields and hosts, broken links, UI files and stray generated files', () => {
    const skill = skillCopy();
    const append = (file, text) => writeFileSync(path.join(skill, file), text, { flag: 'a' });
    try {
        assert.deepEqual(validateSkill(skill), []);
        append('references/otp-flow.md', '\nCall `widget/resendViaVoice` on https://api.msg91.com/api/v5 as a fallback.\n');
        writeFileSync(path.join(skill, 'references/dynamic-config.md'), readFileSync(path.join(skill, 'references/dynamic-config.md'), 'utf8').replace('<!-- field-map:end -->', '| `expiryTime` | minutes | Show an expiry countdown |\n<!-- field-map:end -->'));
        writeFileSync(path.join(skill, 'SKILL.md'), readFileSync(path.join(skill, 'SKILL.md'), 'utf8').replace('`references/captcha.md`', '`references/captcha-guide.md`'));
        writeFileSync(path.join(skill, GENERATED_DIR, 'notes.md'), 'hand-written');
        writeFileSync(path.join(skill, 'templates/widget.html'), '<div></div>');
        const problems = validateSkill(skill).join('\n');
        assert.match(problems, /"widget\/resendViaVoice", which is not in the production contract/);
        assert.match(problems, /host "api\.msg91\.com"/);
        assert.match(problems, /"expiryTime", which production does not read/);
        assert.match(problems, /broken reference "references\/captcha-guide\.md"/);
        assert.match(problems, /unexpected file in references\/generated: notes\.md/);
        assert.match(problems, /UI file in the skill: templates\/widget\.html/);
    } finally {
        rmSync(skill, { recursive: true, force: true });
    }
});

test('write-marker records the version and the published URLs, no credentials, and keeps the first date on update', () => {
    const dir = tmp('project');
    try {
        mkdirSync(path.join(dir, 'lib'));
        cpSync(path.join(SKILL_ROOT, 'templates/msg91-otp-core.js'), path.join(dir, 'lib/otp.js'));
        writeFileSync(path.join(dir, 'config.js'), "export const otp = { widgetId: '366b', tokenAuth: 'secret-token' };");
        assert.equal(run('write-marker.mjs', ['--project', dir, '--integration', 'lib/otp.js']).status, 0);
        const text = readFileSync(path.join(dir, MARKER_FILE), 'utf8');
        const marker = JSON.parse(text);
        assert.deepEqual([marker.skill, marker.widget, marker.version], ['otp-widget-builder', 'otp', versionDoc().version]);
        assert.equal(marker.versionUrl, VERSION_URL);
        assert.equal(marker.releaseNotesUrl, RELEASE_NOTES_URL);
        assert.ok(marker.check.includes(CHECK_SCRIPT_URL));
        assert.equal(marker.contractHash, contract().source.sourceHash);
        assert.match(marker.integration[0].sha256, /^[0-9a-f]{64}$/);
        assert.doesNotMatch(text, /366b|secret-token|tokenAuth|widgetId/, 'nothing from the project\'s configuration is stored');

        writeFileSync(path.join(dir, MARKER_FILE), JSON.stringify({ ...marker, version: '1.9.0', generated: '2026-01-01' }));
        assert.equal(run('write-marker.mjs', ['--project', dir, '--integration', 'lib/otp.js']).status, 0);
        const updated = JSON.parse(readFileSync(path.join(dir, MARKER_FILE), 'utf8'));
        assert.deepEqual([updated.generated, updated.previousVersion, updated.version], ['2026-01-01', '1.9.0', versionDoc().version]);
        assert.equal(run('write-marker.mjs', ['--project', dir]).status, 2);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a project written by write-marker is checked by the bundled check script (older, current, cannot check)', () => {
    const dir = tmp('project');
    const source = sourceCopy((published) => editJson(path.join(published, 'version.json'), (v) => {
        v.releases.unshift({ version: NEXT, released: '2099-01-10', summary: 'Required change.', changes: ['Verify needs a device id.'], affects_existing: true, update_required: true, update_steps: ['Replace the integration file.'] });
        Object.assign(v, { version: NEXT, released: '2099-01-10', summary: 'Required change.' });
    }));
    try {
        mkdirSync(path.join(dir, 'lib'));
        cpSync(path.join(SKILL_ROOT, 'templates/msg91-otp-core.js'), path.join(dir, 'lib/otp.js'));
        run('write-marker.mjs', ['--project', dir, '--integration', 'lib/otp.js']);
        const current = run('check-version.mjs', ['--project', dir, '--url', path.join(SKILL_ROOT, 'version.json')]);
        assert.equal(current.status, 0, current.stderr);
        const older = run('check-version.mjs', ['--project', dir, '--url', path.join(source, SOURCE_PUBLISHED_DIR, 'version.json')]);
        assert.equal(older.status, 20);
        assert.ok(older.stdout.includes(`latest version is ${NEXT}`));
        assert.match(older.stdout, /\[UPDATE REQUIRED\]/);
        assert.match(older.stdout, /1\. Replace the integration file\./);
        const failed = run('check-version.mjs', ['--project', dir, '--url', path.join(dir, 'missing.json')]);
        assert.equal(failed.status, 2);
        assert.doesNotMatch(failed.stdout + failed.stderr, /Up to date/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
        rmSync(source, { recursive: true, force: true });
    }
});
