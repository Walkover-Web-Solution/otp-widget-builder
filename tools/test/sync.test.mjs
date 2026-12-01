// Tests for the sync pipeline: extraction from the real source, and proof that production
// changes are detected (stale files, missing field mapping, unimplemented endpoint) on a copy
// of the repository.

import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test as nodeTest } from 'node:test';
import { ExtractError, extractContract, readSources } from '../sync/extract.mjs';
import { buildGeneratedFiles, staleFiles } from '../sync/generate.mjs';
import { GENERATED_DIR, SKILL_ROOT, SOURCE_BRANCH, SOURCE_REPOSITORY, resolveSourceRoot } from '../sync/paths.mjs';
import { validateSkill } from '../validate.mjs';

// These tests read the real widget source. Without a checkout they are skipped, not passed.
const SOURCE_ROOT = resolveSourceRoot();
const test = (name, fn) => nodeTest(name, { skip: SOURCE_ROOT ? false : `needs a checkout of ${SOURCE_REPOSITORY}@${SOURCE_BRANCH} (--source, OTP_WIDGET_SOURCE or ../OTP-widget-web)` }, fn);
const SKILL_ITEMS = ['SKILL.md', 'README.md', 'LICENSE', 'CHANGELOG.md', 'version.json', 'references', 'templates', 'scripts', 'plugins', '.claude-plugin'];

// A temporary copy of the skill with a copy of the widget source inside it, at .widget-source
// (the same place the sync workflow checks the source out).
const src = (dir) => path.join(dir, '.widget-source');
function copyRepo() {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'otp-skill-'));
    cpSync(path.join(SOURCE_ROOT, 'core-js/src'), path.join(src(dir), 'core-js/src'), { recursive: true });
    SKILL_ITEMS.forEach((item) => cpSync(path.join(SKILL_ROOT, item), path.join(dir, item), { recursive: true }));
    return dir;
}

function edit(dir, relative, change) {
    const file = path.join(dir, relative);
    const before = readFileSync(file, 'utf8');
    const after = change(before);
    assert.notEqual(after, before, `edit of ${relative} changed nothing`);
    writeFileSync(file, after);
}

function snapshot(dir) {
    const out = {};
    const walk = (current) => readdirSync(current).forEach((name) => {
        const full = path.join(current, name);
        if (statSync(full).isDirectory()) {
            walk(full);
        } else {
            out[path.relative(dir, full)] = readFileSync(full, 'utf8');
        }
    });
    walk(dir);
    return out;
}

// Subset checks only: when production adds an endpoint or a field, this test must keep passing
// (the stale-file and validation checks are what flag the change).
test('extracts the production contract from the real source', () => {
    const contract = extractContract(readSources(SOURCE_ROOT));
    const has = (list, items, label) => items.forEach((item) => assert.ok(list.includes(item), `${label}: missing ${item}`));
    has(contract.endpoints.map((e) => `${e.method} ${e.path}`), [
        'GET /widget/getWidgetProcess',
        'POST /widget/sendOtp',
        'POST /widget/verifyOtp',
        'POST /widget/retryOtp',
        'POST /widget/isOneTapAuthenticated',
        'GET /widget/getTruecallerSession',
        'GET /widget/truecallerStatus/{requestId}',
    ], 'endpoints');
    const byKey = Object.fromEntries(contract.endpoints.map((e) => [e.serviceMethod, e]));
    has(byKey.sendOtp.body, ['tokenAuth', 'widgetId', 'identifier'], 'sendOtp body');
    has(byKey.sendOtp.optionalBody, ['requestVariables', 'token'], 'sendOtp optional body');
    has(byKey.retryOtp.body, ['tokenAuth', 'widgetId', 'reqId', 'retryChannel'], 'retryOtp body');
    has(byKey.verifyOtp.body, ['tokenAuth', 'widgetId', 'otp', 'reqId'], 'verifyOtp body');
    has(byKey.getTruecallerSession.query, ['widgetId', 'isMobileSdk'], 'truecaller query');
    has(byKey.getTruecallerSession.optionalQuery, ['identifier'], 'truecaller optional query');
    has(byKey.sendOtp.responseFieldsRead, ['access-token', 'invisibleVerified', 'message', 'type'], 'sendOtp response');
    contract.endpoints.forEach((e) => {
        assert.match(e.method, /^(GET|POST|PUT|PATCH|DELETE)$/);
        assert.match(e.path, /^\/widget\//);
        assert.ok(e.responseFieldsRead.length > 0, `${e.path}: no response fields found`);
    });
    assert.equal(contract.transport.headers.tokenAuth, '<tokenAuth>');
    assert.match(contract.source.sourceHash, /^[0-9a-f]{16}$/);
    has(contract.widgetProcessFields.map((f) => f.path),
        ['otpLength', 'truecaller', 'widgetMeta.captcha_type', 'processes[].channel.value', 'retryTime', 'retryCount'], 'getWidgetProcess fields');
});

test('generated files in the repository are current and the skill validates', () => {
    assert.deepEqual(staleFiles(SKILL_ROOT, SOURCE_ROOT), []);
    assert.deepEqual(validateSkill(SKILL_ROOT, SOURCE_ROOT), []);
});

test('generation is deterministic and writes only into references/generated', () => {
    const dir = copyRepo();
    try {
        const before = snapshot(dir);
        assert.deepEqual(buildGeneratedFiles(src(dir)).files, buildGeneratedFiles(src(dir)).files);
        edit(dir, '.widget-source/core-js/src/config/config.js', (s) => s.replace("fallbackApiUrl: 'https://msg91backup.phone91.com/api/v5'", "fallbackApiUrl: 'https://backup2.msg91.com/api/v5'"));
        const { files } = buildGeneratedFiles(src(dir));
        Object.entries(files).forEach(([name, content]) => writeFileSync(path.join(dir, GENERATED_DIR, name), content));
        const after = snapshot(dir);
        const changed = Object.keys(after).filter((file) => after[file] !== before[file]);
        assert.ok(changed.length > 0);
        changed.forEach((file) => assert.ok(
            file.startsWith(`${GENERATED_DIR}/`) || file === '.widget-source/core-js/src/config/config.js',
            `hand-written file was modified by generation: ${file}`
        ));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a new production endpoint is picked up, makes the files stale and fails validation until handled', () => {
    const dir = copyRepo();
    try {
        edit(dir, '.widget-source/core-js/src/config/config.js', (s) => s.replace(
            '    isOneTapAuthenticated:',
            '    checkSession: (baseUrl) => `${baseUrl}/widget/checkVerifiedSession`,\n    isOneTapAuthenticated:'
        ));
        edit(dir, '.widget-source/core-js/src/services/OTPService.js', (s) => s.replace(
            '    async getIpInfo(',
            "    async checkSession(request) {\n        const url = API_ENDPOINTS.checkSession(this.currentBaseUrl);\n        return this.request(url, {\n            method: 'POST',\n            body: JSON.stringify(request)\n        });\n    }\n\n    async getIpInfo("
        ));
        edit(dir, '.widget-source/core-js/src/core/OTPWidget.js', (s) => s.replace(
            '    getWidgetData() {',
            '    async checkSession() {\n        const request = {\n            widgetId: this.config.widgetId,\n            cookieId: this.cookieId\n        };\n        const response = await this.otpService.checkSession(request);\n        return response.sessionVerified;\n    }\n\n    getWidgetData() {'
        ));
        const added = extractContract(readSources(src(dir))).endpoints.find((e) => e.key === 'checkSession');
        assert.deepEqual(
            { method: added.method, path: added.path, body: added.body, read: added.responseFieldsRead },
            { method: 'POST', path: '/widget/checkVerifiedSession', body: ['widgetId', 'cookieId'], read: ['sessionVerified'] }
        );
        assert.equal(staleFiles(dir, src(dir)).length, 3, 'all generated files carry the contract hash, so all are stale');
        const problems = validateSkill(dir, src(dir));
        assert.ok(problems.some((p) => p.includes('stale generated file')));

        const { files } = buildGeneratedFiles(src(dir));
        Object.entries(files).forEach(([name, content]) => writeFileSync(path.join(dir, GENERATED_DIR, name), content));
        assert.ok(files['api-contract.md'].includes('### POST /widget/checkVerifiedSession'));
        const afterSync = validateSkill(dir, src(dir));
        assert.deepEqual(afterSync, ['templates/msg91-otp-core.js: does not implement POST /widget/checkVerifiedSession; production added or renamed it']);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a new getWidgetProcess field read by production must be described in the hand-written field map', () => {
    const dir = copyRepo();
    try {
        edit(dir, '.widget-source/core-js/src/core/OTPWidget.js', (s) => s.replace(
            'this.processes = widgetData.processes || [];',
            'this.processes = widgetData.processes || [];\n                this.autoSubmit = Boolean(widgetData.autoSubmit);'
        ));
        const { files } = buildGeneratedFiles(src(dir));
        assert.ok(files['widget-process-fields.md'].includes('| `autoSubmit` |'));
        Object.entries(files).forEach(([name, content]) => writeFileSync(path.join(dir, GENERATED_DIR, name), content));
        assert.deepEqual(validateSkill(dir, src(dir)), ['dynamic-config.md: production reads "autoSubmit" but the field map does not describe it']);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a changed production constant is flagged against the core template', () => {
    const dir = copyRepo();
    try {
        edit(dir, '.widget-source/core-js/src/truecaller/truecaller.constants.js', (s) => s.replace('TRUECALLER_POLL_INTERVAL_MS = 1000', 'TRUECALLER_POLL_INTERVAL_MS = 2000'));
        const { files } = buildGeneratedFiles(src(dir));
        Object.entries(files).forEach(([name, content]) => writeFileSync(path.join(dir, GENERATED_DIR, name), content));
        assert.ok(validateSkill(dir, src(dir)).some((p) => p.includes('Truecaller poll interval differs from production')));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('hand-written files may not mention an endpoint, field or host that production does not have', () => {
    const dir = copyRepo();
    try {
        edit(dir, 'references/otp-flow.md', (s) => `${s}\nCall \`widget/resendViaVoice\` on https://api.msg91.com/api/v5 as a fallback.\n`);
        edit(dir, 'references/dynamic-config.md', (s) => s.replace('<!-- field-map:end -->', '| `expiryTime` | minutes | Show an expiry countdown |\n<!-- field-map:end -->'));
        const problems = validateSkill(dir, src(dir));
        assert.ok(problems.some((p) => p.includes('"widget/resendViaVoice", which is not in the production contract')));
        assert.ok(problems.some((p) => p.includes('host "api.msg91.com"')));
        assert.ok(problems.some((p) => p.includes('"expiryTime", which production does not read')));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('broken links, a missing file and a stray file in generated/ are reported', () => {
    const dir = copyRepo();
    try {
        edit(dir, 'SKILL.md', (s) => s.replace('`references/captcha.md`', '`references/captcha-guide.md`'));
        writeFileSync(path.join(dir, GENERATED_DIR, 'notes.md'), 'hand-written');
        const problems = validateSkill(dir, src(dir));
        assert.ok(problems.some((p) => p.includes('broken reference "references/captcha-guide.md"')));
        assert.ok(problems.some((p) => p.includes('unexpected file') && p.includes('notes.md')));
        rmSync(path.join(dir, 'references/truecaller.md'));
        assert.ok(validateSkill(dir, src(dir)).some((p) => p.includes('missing file') && p.includes('truecaller.md')));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a refactor the extractor does not understand fails loudly instead of emitting a partial contract', () => {
    const dir = copyRepo();
    try {
        edit(dir, '.widget-source/core-js/src/config/config.js', (s) => s.replace('export const API_ENDPOINTS', 'export const ENDPOINTS'));
        assert.throws(() => extractContract(readSources(src(dir))), ExtractError);
        assert.ok(validateSkill(dir, src(dir)).some((p) => p.startsWith('generator failed')));
        const dir2 = copyRepo();
        rmSync(path.join(src(dir2), 'core-js/src/services/OTPService.js'));
        assert.throws(() => readSources(src(dir2)), /source file missing/);
        rmSync(dir2, { recursive: true, force: true });
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a production edit that changes no API detail does not make the references stale', () => {
    const dir = copyRepo();
    try {
        edit(dir, '.widget-source/core-js/src/core/UIManager.js', (s) => s.replace("'Please enter valid mobile number'", "'Enter a valid mobile number'"));
        edit(dir, '.widget-source/core-js/src/core/OTPWidget.js', (s) => s.replace("console.log('[MSG91 OTP] OTP verified successfully');", ''));
        assert.deepEqual(staleFiles(dir, src(dir)), []);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
