// Tests for versioning: version.json shape, the release tool, relevant-change detection, and the
// scripts a user's assistant runs (check-version, write-marker). No network: check-version is
// pointed at local version files.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { applyRelease, bumpVersion, contractChanges, draftFromSync } from '../release.mjs';
import { compareDeployedCopy, writeDeployedCopy } from '../publish-version.mjs';
import { GENERATED_DIR, MARKER_FILE, SKILL_ROOT, SOURCE_VERSION_FILE, VERSION_URL } from '../sync/paths.mjs';
import { validateVersionFile } from '../validate.mjs';

const read = (file) => readFileSync(path.join(SKILL_ROOT, file), 'utf8');
const versionDoc = () => JSON.parse(read('version.json'));
const contract = () => JSON.parse(read(`${GENERATED_DIR}/contract.json`));
const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'otp-version-'));
const run = (script, args, cwd) => spawnSync(process.execPath, [path.join(SKILL_ROOT, 'scripts', script), ...args], { cwd, encoding: 'utf8' });

function release(version, flags = {}) {
    return {
        version, released: '2027-01-10', summary: `Release ${version}`, changes: [`Change in ${version}`],
        affects_existing: false, update_required: false, update_steps: [], ...flags,
    };
}
function published(dir, releases) {
    const doc = { ...versionDoc(), version: releases[0].version, released: releases[0].released, summary: releases[0].summary, releases };
    const file = path.join(dir, 'published-version.json');
    writeFileSync(file, JSON.stringify(doc));
    return file;
}

// ---------- version.json ----------

test('version.json has the shape the MSG91 panel reads and matches CHANGELOG.md', () => {
    const doc = versionDoc();
    assert.deepEqual(validateVersionFile(doc, read('CHANGELOG.md')), []);
    assert.deepEqual(Object.keys(doc), ['skill', 'widget', 'version', 'released', 'summary', 'skill_url', 'instructions_url', 'release_notes_url', 'releases']);
    assert.equal(doc.skill, 'otp-widget-builder');
    assert.equal(doc.widget, 'otp');
    assert.equal(VERSION_URL, 'https://verify.msg91.com/skill/version.json', 'published by the widget deployment, next to otp-provider.js');
    assert.ok(read('scripts/check-version.mjs').includes(`'${VERSION_URL}'`));
    assert.ok(doc.instructions_url.endsWith('/main/SKILL.md'));
});

test('validateVersionFile rejects a wrong shape, wrong order, a draft, and a missing changelog entry', () => {
    const changelog = read('CHANGELOG.md');
    const good = versionDoc();
    const broken = (change) => {
        const doc = JSON.parse(JSON.stringify(good));
        change(doc);
        return validateVersionFile(doc, changelog).join('\n');
    };
    assert.match(broken((d) => { d.version = '9.9.9'; }), /top-level "version" must equal releases\[0\]/);
    assert.match(broken((d) => { d.extra = 1; }), /top-level keys must be exactly/);
    assert.match(broken((d) => { delete d.releases[0].update_steps; }), /releases\[0\]: keys must be exactly/);
    assert.match(broken((d) => { d.releases[0].update_required = true; d.releases[0].affects_existing = false; }), /update_required implies affects_existing/);
    assert.match(broken((d) => { d.releases[0].summary = 'DRAFT, review'; d.summary = 'DRAFT, review'; }), /still a draft/);
    assert.match(broken((d) => { d.releases.push(release('3.0.0')); }), /newest first/);
    assert.match(broken((d) => { d.releases.unshift(release('2.1.0')); Object.assign(d, { version: '2.1.0', released: '2027-01-10', summary: 'Release 2.1.0' }); }), /CHANGELOG.md: no entry "## 2.1.0/);
    assert.match(broken((d) => { d.widget = 'chat'; }), /"widget" must be "otp"/);
});

// ---------- release tool ----------

test('bumpVersion', () => {
    assert.equal(bumpVersion('2.0.0', 'patch'), '2.0.1');
    assert.equal(bumpVersion('2.0.9', 'minor'), '2.1.0');
    assert.equal(bumpVersion('2.3.4', 'major'), '3.0.0');
    assert.throws(() => bumpVersion('2.0.0', 'big'));
});

test('applyRelease adds the release to version.json and CHANGELOG.md, and the result validates', () => {
    const dir = tmp();
    try {
        ['version.json', 'CHANGELOG.md'].forEach((file) => cpSync(path.join(SKILL_ROOT, file), path.join(dir, file)));
        const before = versionDoc();
        const made = applyRelease(dir, {
            bump: 'patch', summary: 'Clearer hand-over text.', changes: ['Reworded the UI contract.'],
            affects_existing: false, update_required: false, update_steps: ['ignored'],
        }, '2027-01-10');
        const doc = JSON.parse(readFileSync(path.join(dir, 'version.json'), 'utf8'));
        const changelog = readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
        assert.equal(made.version, bumpVersion(before.version, 'patch'));
        assert.equal(doc.version, made.version);
        assert.equal(doc.releases.length, before.releases.length + 1);
        assert.deepEqual(doc.releases[0].update_steps, [], 'no steps when existing widgets are not affected');
        assert.deepEqual(doc.releases[1], before.releases[0], 'earlier releases are untouched');
        assert.ok(changelog.indexOf(`## ${made.version} (2027-01-10)`) < changelog.indexOf(`## ${before.version} (`), 'newest first');
        assert.deepEqual(validateVersionFile(doc, changelog), []);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('relevant-change detection: an unchanged contract produces no release', () => {
    assert.equal(draftFromSync(contract(), contract()), null);
    assert.deepEqual(contractChanges(contract(), contract()).changes, []);
});

test('relevant-change detection: additions are optional updates, request changes are required', () => {
    const base = contract();
    const edit = (change) => {
        const next = contract();
        change(next);
        return draftFromSync(base, next);
    };
    const verify = (c) => c.endpoints.find((e) => e.path === '/widget/verifyOtp');

    const added = edit((c) => { c.widgetProcessFields.push({ path: 'autoSubmit', readIn: ['core/OTPWidget.js'] }); verify(c).optionalBody.push('deviceId'); });
    assert.equal(added.bump, 'minor');
    assert.equal(added.affects_existing, true);
    assert.equal(added.update_required, false);
    assert.ok(added.changes.some((line) => line.includes('`autoSubmit`')));
    assert.ok(added.changes.some((line) => line.includes('optional body field `deviceId`')));
    assert.match(added.summary, /^DRAFT/);

    const requiredField = edit((c) => { verify(c).body.push('deviceId'); });
    assert.equal(requiredField.update_required, true);
    assert.ok(requiredField.changes[0].includes('POST /widget/verifyOtp: new body field `deviceId`'));

    const removed = edit((c) => { c.endpoints = c.endpoints.filter((e) => e.key !== 'isOneTapAuthenticated'); });
    assert.equal(removed.update_required, true);
    assert.ok(removed.changes[0].startsWith('API call removed: POST /widget/isOneTapAuthenticated'));

    const renamed = edit((c) => { verify(c).path = '/widget/verify'; });
    assert.equal(renamed.update_required, true);

    const newCall = edit((c) => { c.endpoints.push({ ...verify(c), key: 'checkSession', path: '/widget/checkVerifiedSession' }); });
    assert.equal(newCall.update_required, false);
    assert.ok(newCall.changes[0].startsWith('New API call: POST /widget/checkVerifiedSession'));

    const header = edit((c) => { c.transport.headers['X-Widget'] = '1'; });
    assert.equal(header.update_required, true);

    const defaultsOnly = edit((c) => { c.defaults.retryTimeSeconds = 30; });
    assert.equal(defaultsOnly.bump, 'patch');
    assert.equal(defaultsOnly.update_required, false);

    const captcha = edit((c) => { c.captcha.types.push(4); });
    assert.equal(captcha.update_required, true);
});

// ---------- check-version ----------

function project(markerVersion, { modify = false } = {}) {
    const dir = tmp();
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    cpSync(path.join(SKILL_ROOT, 'templates/msg91-otp-core.js'), path.join(dir, 'src/msg91-otp-core.js'));
    const written = run('write-marker.mjs', ['--project', dir, '--integration', 'src/msg91-otp-core.js']);
    assert.equal(written.status, 0, written.stderr);
    const markerPath = path.join(dir, MARKER_FILE);
    const marker = JSON.parse(readFileSync(markerPath, 'utf8'));
    writeFileSync(markerPath, JSON.stringify({ ...marker, version: markerVersion }));
    if (modify) {
        writeFileSync(path.join(dir, 'src/msg91-otp-core.js'), '// customised by the user\n', { flag: 'a' });
    }
    return dir;
}

test('check-version: project on the latest version is up to date (exit 0)', () => {
    const dir = project('2.0.0');
    try {
        const result = run('check-version.mjs', ['--project', dir, '--url', published(dir, [release('2.0.0')])]);
        assert.equal(result.status, 0);
        assert.match(result.stdout, /generated with 2\.0\.0; the latest version is 2\.0\.0/);
        assert.match(result.stdout, /Up to date/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('check-version: an older marker lists the releases in between, newest first (exit 10)', () => {
    const dir = project('2.0.0');
    try {
        const url = published(dir, [
            release('2.2.0', { affects_existing: true, update_steps: ['Replace the integration file.'] }),
            release('2.1.0'),
            release('2.0.0'),
            release('1.9.0'),
        ]);
        const result = run('check-version.mjs', ['--project', dir, '--url', url]);
        assert.equal(result.status, 10);
        assert.match(result.stdout, /2 newer releases: 1 affects widgets generated earlier, 0 must be applied/);
        assert.ok(result.stdout.indexOf('2.2.0 (') < result.stdout.indexOf('2.1.0 ('));
        assert.ok(!result.stdout.includes('1.9.0 ('), 'older releases are not listed');
        assert.match(result.stdout, /\[affects existing widgets\]/);
        assert.match(result.stdout, /1\. Replace the integration file\./);
        assert.match(result.stdout, /\[no effect on existing widgets\]/);

        const json = JSON.parse(run('check-version.mjs', ['--project', dir, '--url', url, '--json']).stdout);
        assert.equal(json.status, 'newer-available');
        assert.deepEqual(json.newerReleases.map((r) => r.version), ['2.2.0', '2.1.0']);
        assert.deepEqual(json.affectExisting, ['2.2.0']);
        assert.deepEqual(json.integration, [{ path: 'src/msg91-otp-core.js', state: 'unchanged' }]);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('check-version: a required release is reported as required (exit 20)', () => {
    const dir = project('2.0.0');
    try {
        const url = published(dir, [release('2.1.0', { affects_existing: true, update_required: true, update_steps: ['Do it.'] }), release('2.0.0')]);
        const result = run('check-version.mjs', ['--project', dir, '--url', url]);
        assert.equal(result.status, 20);
        assert.match(result.stdout, /1 must be applied for the widget to keep working/);
        assert.match(result.stdout, /\[UPDATE REQUIRED\]/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('check-version: an integration file the user changed is flagged so it is not overwritten', () => {
    const dir = project('2.0.0', { modify: true });
    try {
        const result = run('check-version.mjs', ['--project', dir, '--url', published(dir, [release('2.1.0'), release('2.0.0')])]);
        assert.match(result.stdout, /src\/msg91-otp-core\.js was changed in this project after it was generated\. Do not overwrite it/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('check-version: when it cannot check it says so and never reports up to date (exit 2)', () => {
    const dir = project('2.0.0');
    const empty = tmp();
    try {
        const unreachable = run('check-version.mjs', ['--project', dir, '--url', path.join(dir, 'missing.json')]);
        assert.equal(unreachable.status, 2);
        assert.match(unreachable.stderr, /Could not check for a newer version/);
        assert.match(unreachable.stderr, /does not mean the project is up to date/);
        assert.doesNotMatch(unreachable.stdout + unreachable.stderr, /Up to date/);

        const noMarker = run('check-version.mjs', ['--project', empty, '--url', published(dir, [release('2.0.0')])]);
        assert.equal(noMarker.status, 2);
        assert.match(noMarker.stderr, /no marker file/);

        const withFrom = run('check-version.mjs', ['--project', empty, '--from', '1.2.0', '--url', published(dir, [release('2.0.0', { affects_existing: true, update_steps: ['x'] })])]);
        assert.equal(withFrom.status, 10);

        writeFileSync(path.join(dir, 'bad.json'), '{"version":"2.0.0"}');
        assert.equal(run('check-version.mjs', ['--project', dir, '--url', path.join(dir, 'bad.json')]).status, 2);
    } finally {
        rmSync(dir, { recursive: true, force: true });
        rmSync(empty, { recursive: true, force: true });
    }
});

test('check-version against the real version.json of this repository: a 1.x project is told about 2.0.0', () => {
    const empty = tmp();
    try {
        const result = run('check-version.mjs', ['--project', empty, '--from', '1.2.0', '--url', path.join(SKILL_ROOT, 'version.json')]);
        assert.equal(result.status, 10);
        assert.match(result.stdout, /2\.0\.0 \(2026-12-01\) \[affects existing widgets\]/);
    } finally {
        rmSync(empty, { recursive: true, force: true });
    }
});

// ---------- write-marker ----------

test('write-marker records skill, version, contract hash and a checksum, and keeps the first date on update', () => {
    const dir = tmp();
    try {
        mkdirSync(path.join(dir, 'lib'));
        cpSync(path.join(SKILL_ROOT, 'templates/msg91-otp-core.js'), path.join(dir, 'lib/otp.js'));
        assert.equal(run('write-marker.mjs', ['--project', dir, '--integration', 'lib/otp.js']).status, 0);
        const marker = JSON.parse(readFileSync(path.join(dir, MARKER_FILE), 'utf8'));
        assert.equal(marker.skill, 'otp-widget-builder');
        assert.equal(marker.widget, 'otp');
        assert.equal(marker.version, versionDoc().version);
        assert.equal(marker.contractHash, contract().source.sourceHash);
        assert.match(marker.generated, /^\d{4}-\d{2}-\d{2}$/);
        assert.equal(marker.integration[0].path, 'lib/otp.js');
        assert.match(marker.integration[0].sha256, /^[0-9a-f]{64}$/);
        assert.doesNotMatch(JSON.stringify(marker), /tokenAuth|widgetId/, 'no credentials in the marker');

        writeFileSync(path.join(dir, MARKER_FILE), JSON.stringify({ ...marker, version: '1.9.0', generated: '2026-01-01' }));
        assert.equal(run('write-marker.mjs', ['--project', dir, '--integration', 'lib/otp.js']).status, 0);
        const updated = JSON.parse(readFileSync(path.join(dir, MARKER_FILE), 'utf8'));
        assert.equal(updated.generated, '2026-01-01');
        assert.equal(updated.previousVersion, '1.9.0');
        assert.equal(updated.version, versionDoc().version);

        assert.equal(run('write-marker.mjs', ['--project', dir]).status, 2);
        assert.equal(run('write-marker.mjs', ['--project', dir, '--integration', 'nope.js']).status, 2);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

// ---------- the copy the widget deployment publishes ----------

test('publish-version: the copy in the widget source is written from version.json and drift is detected', () => {
    const source = tmp();
    try {
        assert.equal(compareDeployedCopy(SKILL_ROOT, source), 'missing');
        const target = writeDeployedCopy(SKILL_ROOT, source);
        assert.equal(path.relative(source, target).split(path.sep).join('/'), SOURCE_VERSION_FILE);
        assert.equal(readFileSync(target, 'utf8'), read('version.json'), 'byte-identical copy');
        assert.equal(compareDeployedCopy(SKILL_ROOT, source), 'same');
        writeFileSync(target, read('version.json').replace('"2.0.0"', '"2.0.1"'));
        assert.equal(compareDeployedCopy(SKILL_ROOT, source), 'different');

        mkdirSync(path.join(source, 'core-js/src/config'), { recursive: true });
        writeFileSync(path.join(source, 'core-js/src/config/config.js'), '');
        const cli = (args) => spawnSync(process.execPath, [path.join(SKILL_ROOT, 'tools/publish-version.mjs'), '--source', source, ...args], { encoding: 'utf8' });
        assert.equal(cli(['--check']).status, 1);
        assert.equal(cli([]).status, 0);
        assert.equal(cli(['--check']).status, 0);
    } finally {
        rmSync(source, { recursive: true, force: true });
    }
});
