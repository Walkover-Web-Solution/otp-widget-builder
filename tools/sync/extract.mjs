// Reads the widget source in core-js/src and extracts the API contract the code really uses.
// No dependencies. Every extractor throws when the source no longer has the shape it expects,
// so a refactor makes the sync fail loudly instead of producing an empty or partial contract.

import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

export const SOURCE_DIR = 'core-js/src';

export const SOURCE_FILES = {
    config: 'core-js/src/config/config.js',
    service: 'core-js/src/services/OTPService.js',
    widget: 'core-js/src/core/OTPWidget.js',
    ui: 'core-js/src/core/UIManager.js',
    captcha: 'core-js/src/core/CaptchaManager.js',
    phone: 'core-js/src/core/IntlPhoneManager.js',
    truecallerConstants: 'core-js/src/truecaller/truecaller.constants.js',
    truecallerUtils: 'core-js/src/truecaller/truecaller.utils.js',
    truecallerRunner: 'core-js/src/truecaller/truecaller-verification.runner.js',
    main: 'core-js/src/main.js',
};

// Controller helpers that read a response without calling the service themselves.
const RESPONSE_HELPERS = {
    isVerifyLimitReached: ['verifyOtp', 'retryOtp'],
    shouldHideResend: ['retryOtp'],
    handleOneTapResponse: ['isOneTapAuthenticated'],
    handleOneTapResponseForExposeMethod: ['isOneTapAuthenticated'],
};

// Loop variables in UIManager.js that hold one item of widgetData.processes.
const PROCESS_ITEM_ALIASES = ['p', 'process'];

const NOT_FIELDS = new Set([
    'length', 'map', 'filter', 'forEach', 'find', 'some', 'every', 'includes', 'push', 'join',
    'toString', 'trim', 'toUpperCase', 'toLowerCase', 'startsWith', 'replace', 'then', 'catch',
]);

export class ExtractError extends Error {}

function fail(message) {
    throw new ExtractError(message);
}

function must(value, message) {
    if (value == null || value === false || (Array.isArray(value) && value.length === 0)) {
        fail(message);
    }
    return value;
}

function uniq(list) {
    return [...new Set(list)];
}

// Keys of an object literal body, including shorthand properties ("reqId,").
function objectKeys(literalBody) {
    const parts = [];
    let depth = 0;
    let current = '';
    for (const char of literalBody) {
        if ('([{'.includes(char)) depth += 1;
        if (')]}'.includes(char)) depth -= 1;
        if (char === ',' && depth === 0) {
            parts.push(current);
            current = '';
        } else {
            current += char;
        }
    }
    parts.push(current);
    return uniq(
        parts
            .map((part) => part.trim().match(/^([A-Za-z_]\w*)\s*(?::|$)/))
            .filter(Boolean)
            .map((m) => m[1])
    );
}

// Class methods are indented with four spaces in this code base.
function splitMethods(source) {
    const starts = [...source.matchAll(/^ {4}(?:async )?([A-Za-z_]\w*)\(([^)]*)\) \{$/gm)];
    return starts.map((match, index) => ({
        name: match[1],
        body: source.slice(match.index, index + 1 < starts.length ? starts[index + 1].index : source.length),
    }));
}

function extractConfig(source) {
    const block = must(
        source.match(/export const API_ENDPOINTS = \{([\s\S]*?)\n\};/),
        'config.js: API_ENDPOINTS block not found'
    )[1];
    const endpoints = [...block.matchAll(/^\s*(\w+):\s*\(([^)]*)\)\s*=>\s*`\$\{baseUrl\}([^`]*)`/gm)].map((m) => ({
        key: m[1],
        path: m[3].replace(/\$\{(\w+)\}/g, '{$1}'),
    }));
    must(endpoints, 'config.js: no endpoints parsed from API_ENDPOINTS');
    const lines = block.split('\n').filter((line) => line.trim() && !line.trim().startsWith('//'));
    if (lines.length !== endpoints.length) {
        fail(`config.js: API_ENDPOINTS has ${lines.length} entries but ${endpoints.length} were parsed`);
    }
    return {
        endpoints,
        defaultApiUrl: must(source.match(/apiUrl:[^\n]*:\s*'([^']+)'/), 'config.js: default apiUrl not found')[1],
        defaultPathPrefix: must(source.match(/envProxy \|\| '([^']+)'/), 'config.js: default proxy path not found')[1],
        fallbackApiUrl: must(source.match(/fallbackApiUrl:\s*'([^']+)'/), 'config.js: fallbackApiUrl not found')[1],
        recaptchaEnterpriseScriptUrl: must(
            source.match(/'(https:\/\/www\.google\.com\/recaptcha\/enterprise\.js[^']*)'/),
            'config.js: reCAPTCHA Enterprise script URL not found'
        )[1],
        envVars: uniq([...source.matchAll(/process\.env\.(\w+)/g)].map((m) => m[1])).sort(),
    };
}

function extractService(source) {
    const headerBlock = must(
        source.match(/headers:\s*\{([\s\S]*?)\.\.\.options\.headers/),
        'OTPService.js: default headers not found'
    )[1];
    const headers = {};
    [...headerBlock.matchAll(/'([\w-]+)':\s*([^,\n]+)/g)].forEach((m) => {
        const value = m[2].trim();
        headers[m[1]] = value.startsWith("'") ? value.replace(/'/g, '') : '<tokenAuth>';
    });
    must(Object.keys(headers), 'OTPService.js: no default headers parsed');

    const methods = {};
    splitMethods(source).forEach(({ name, body }) => {
        const endpoint = body.match(/API_ENDPOINTS\.(\w+)\(/);
        if (!endpoint) {
            return;
        }
        const query = [...body.matchAll(/[?&](\w+)=\$\{/g)].map((m) => m[1]);
        const params = body.match(/new URLSearchParams\(\{([\s\S]*?)\}\)/);
        if (params) {
            query.push(...objectKeys(params[1]));
        }
        methods[name] = {
            endpointKey: endpoint[1],
            method: must(body.match(/method:\s*'(\w+)'/), `OTPService.js: HTTP method not found in ${name}()`)[1],
            sendsJsonBody: /body:\s*JSON\.stringify\(request\)/.test(body),
            query: uniq(query),
            optionalQuery: uniq([...body.matchAll(/params\.set\('(\w+)'/g)].map((m) => m[1])),
        };
    });
    must(Object.keys(methods), 'OTPService.js: no service methods parsed');

    return {
        headers,
        credentials: must(source.match(/credentials:\s*'(\w+)'/), 'OTPService.js: credentials mode not found')[1],
        fallbackCondition: must(
            source.match(/shouldFallback\(status\) \{\s*return ([^;]+);/),
            'OTPService.js: shouldFallback() not found'
        )[1].trim(),
        fallbackIsSticky: /this\.currentBaseUrl = this\.fallbackBaseUrl;/.test(source),
        errorThrown: must(source.match(/throw \{([\s\S]*?)\};/), 'OTPService.js: thrown error shape not found')[1]
            .split('\n').map((line) => line.trim()).filter(Boolean).join(' '),
        methods,
    };
}

function responseFieldsIn(body) {
    const fields = [];
    [...body.matchAll(/\bresponse(?:Data)?\??\.(?:data\??\.)?([A-Za-z_]\w*)/g)].forEach((m) => fields.push(m[1]));
    [...body.matchAll(/\bresponse\[['"]([^'"]+)['"]\]/g)].forEach((m) => fields.push(m[1]));
    return uniq(fields.filter((name) => !NOT_FIELDS.has(name)));
}

function extractCalls(source, fileLabel) {
    const calls = {};
    const add = (serviceMethod) => {
        calls[serviceMethod] ??= { body: [], optionalBody: [], responseFields: [], calledFrom: [] };
        return calls[serviceMethod];
    };
    const methods = splitMethods(source);
    methods.forEach(({ name, body }) => {
        const called = uniq([...body.matchAll(/this\.otpService\.(\w+)\(/g)].map((m) => m[1]));
        if (!called.length) {
            return;
        }
        if (called.length > 1) {
            fail(`${fileLabel}: ${name}() calls more than one service method (${called.join(', ')}); update extract.mjs`);
        }
        const entry = add(called[0]);
        entry.calledFrom.push(`${name}()`);
        const literal = body.match(/const (?:request|sessionRequest) = \{([\s\S]*?)\};/);
        if (literal) {
            entry.body.push(...objectKeys(literal[1]));
        }
        [...body.matchAll(/otpService\.\w+\(\{([\s\S]*?)\}\)/g)].forEach((m) => entry.body.push(...objectKeys(m[1])));
        [...body.matchAll(/\b(?:request|sessionRequest)\.(\w+) = /g)].forEach((m) => entry.optionalBody.push(m[1]));
        entry.responseFields.push(...responseFieldsIn(body));
    });
    Object.entries(RESPONSE_HELPERS).forEach(([helper, serviceMethods]) => {
        const method = methods.find((m) => m.name === helper);
        if (method) {
            serviceMethods.forEach((serviceMethod) => add(serviceMethod).responseFields.push(...responseFieldsIn(method.body)));
        }
    });
    Object.values(calls).forEach((entry) => {
        entry.body = uniq(entry.body);
        entry.optionalBody = uniq(entry.optionalBody).filter((name) => !entry.body.includes(name));
        entry.responseFields = uniq(entry.responseFields).sort();
        entry.calledFrom = uniq(entry.calledFrom);
    });
    return calls;
}

function fieldChains(source, rootPattern) {
    const found = [];
    const pattern = new RegExp(`\\b(?:${rootPattern})((?:\\??\\.[A-Za-z_]\\w*)+)(\\()?`, 'g');
    [...source.matchAll(pattern)].forEach((m) => {
        const segments = m[1].replace(/\?/g, '').split('.').filter(Boolean);
        if (m[2]) {
            segments.pop();
        }
        while (segments.length && NOT_FIELDS.has(segments[segments.length - 1])) {
            segments.pop();
        }
        if (segments.length) {
            found.push(segments.join('.'));
        }
    });
    return found;
}

function extractWidgetProcessFields(sources) {
    const readIn = new Map();
    const note = (fieldPath, file) => {
        if (!readIn.has(fieldPath)) {
            readIn.set(fieldPath, new Set());
        }
        readIn.get(fieldPath).add(file);
    };
    Object.entries(sources).forEach(([key, source]) => {
        const file = SOURCE_FILES[key].replace(`${SOURCE_DIR}/`, '');
        fieldChains(source, 'widgetData').forEach((chain) => note(chain, file));
        fieldChains(source, 'widgetMeta').forEach((chain) => note(`widgetMeta.${chain}`, file));
        if (key === 'ui') {
            fieldChains(source, PROCESS_ITEM_ALIASES.join('|')).forEach((chain) => note(`processes[].${chain}`, file));
        }
    });
    const paths = [...readIn.keys()];
    // Keep leaves only: "widgetType" is dropped when "widgetType.value" is read.
    const leaves = paths.filter((p) => !paths.some((other) => other.startsWith(`${p}.`) || other.startsWith(`${p}[]`)));
    if (!leaves.some((p) => p.startsWith('processes[].'))) {
        fail('UIManager.js: no processes[] fields found; the loop variable names changed (update PROCESS_ITEM_ALIASES)');
    }
    if (leaves.length < 5) {
        fail('fewer than 5 getWidgetProcess fields found; the widgetData variable was probably renamed');
    }
    return leaves.sort().map((fieldPath) => ({ path: fieldPath, readIn: [...readIn.get(fieldPath)].sort() }));
}

function extractConstants(sources) {
    const { widget, captcha, ui, main } = sources;
    const utils = sources.truecallerUtils;
    const truecaller = {};
    [...sources.truecallerConstants.matchAll(/export const (\w+) = ('[^']*'|\d+);/g)].forEach((m) => {
        truecaller[m[1]] = m[2].startsWith("'") ? m[2].slice(1, -1) : Number(m[2]);
    });
    must(Object.keys(truecaller), 'truecaller.constants.js: no constants parsed');
    const number = (source, pattern, label) => Number(must(source.match(pattern), `${label} not found`)[1]);
    const quoted = (text) => uniq([...text.matchAll(/'([^']+)'/g)].map((m) => m[1]));
    return {
        defaults: {
            retryTimeSeconds: number(widget, /Number\(widgetData\.retryTime \|\| (\d+)\)/, 'OTPWidget.js: retryTime default'),
            retryCount: number(widget, /retryCount \?\? (\d+)/, 'OTPWidget.js: retryCount default'),
            otpLength: number(widget, /otpLength \|\| (\d+)/, 'OTPWidget.js: otpLength default'),
            processType: must(widget.match(/processType\?\.value \|\| '(\d+)'/), 'OTPWidget.js: processType default not found')[1],
        },
        oneTapPollIntervalMs: number(widget, /startOneTapPolling\(\) \{[\s\S]*?\}, (\d+)\);/, 'OTPWidget.js: one-tap poll interval'),
        verifyLimitCode: number(widget, /isVerifyLimitReached\(response\) \{[\s\S]*?=== (\d+);/, 'OTPWidget.js: verify limit code'),
        messageSentinels: uniq([
            ...[...widget.matchAll(/message\s*[!=]==\s*'([^']+)'/g)].map((m) => m[1]).filter((value) => value !== 'string'),
            ...[...widget.matchAll(/message\.startsWith\('([^']+)'\)/g)].map((m) => `startsWith:${m[1]}`),
            ...[...widget.matchAll(/\/([a-z ]+)\/i\.test\(message\)/g)].map((m) => `matches:/${m[1]}/i`),
        ]).sort(),
        retryChannelCodes: Object.fromEntries(
            [...must(ui.match(/const channelMap = \{([\s\S]*?)\};/), 'UIManager.js: channelMap not found')[1]
                .matchAll(/'(\d+)':\s*'(\w+)'/g)].map((m) => [m[1], m[2]])
        ),
        retryProcessVia: must(ui.match(/processVia\?\.value\) !== '(\d+)'/), 'UIManager.js: retry processVia value not found')[1],
        captcha: {
            types: uniq([...captcha.matchAll(/this\.captchaType === (\d)/g)].map((m) => Number(m[1]))).sort(),
            scriptUrls: uniq([...captcha.matchAll(/script\.src = '([^']+)'/g)].map((m) => m[1])),
            enterpriseAction: must(captcha.match(/action:\s*'(\w+)'/), 'CaptchaManager.js: enterprise action not found')[1],
        },
        truecaller: {
            ...truecaller,
            enabledWhen: must(utils.match(/return (Number\(widgetData\.truecaller\) === \d+);/), 'truecaller.utils.js: enable check not found')[1],
            deeplinkSchemes: uniq([...utils.matchAll(/\/\^(\w+):\/i/g)].map((m) => `${m[1]}:`)),
            firstPartyHostSuffixes: quoted(must(utils.match(/firstPartySuffixes = \[([^\]]*)\]/), 'truecaller.utils.js: firstPartySuffixes not found')[1]),
            statusValues: uniq([...utils.matchAll(/'(pending|processing|verified|success|failed|fail|error|user_rejected|rejected)'/g)].map((m) => m[1])).sort(),
            responseFields: uniq([...utils.matchAll(/\b(?:payload|normalized|r|session)\??\.([A-Za-z_]\w*)/g)].map((m) => m[1]))
                .filter((name) => !NOT_FIELDS.has(name)).sort(),
        },
        initOptions: {
            required: uniq([...main.matchAll(/userConfig\?\.(\w+)\)/g)].map((m) => m[1]))
                .concat(/typeof userConfig\.success !== 'function'/.test(main) ? ['success'] : []),
            notForwardedAsRequestVariables: quoted(
                must(widget.match(/const skip = new Set\(\[([\s\S]*?)\]\);/), 'OTPWidget.js: requestVariables skip list not found')[1]
            ),
            exposedGlobals: uniq([...main.matchAll(/window\.(\w+) = function/g)].map((m) => m[1])).filter((name) => !name.startsWith('test')),
        },
    };
}

export function readSources(repoRoot) {
    const sources = {};
    Object.entries(SOURCE_FILES).forEach(([key, relative]) => {
        try {
            sources[key] = readFileSync(path.join(repoRoot, relative), 'utf8');
        } catch {
            fail(`source file missing: ${relative} (update SOURCE_FILES in extract.mjs if it moved)`);
        }
    });
    return sources;
}

export function extractContract(sources) {
    const config = extractConfig(sources.config);
    const service = extractService(sources.service);
    const calls = {
        ...extractCalls(sources.widget, 'OTPWidget.js'),
        ...extractCalls(sources.truecallerRunner, 'truecaller-verification.runner.js'),
    };
    const constants = extractConstants(sources);

    const endpoints = config.endpoints.map(({ key, path: endpointPath }) => {
        const serviceEntry = Object.entries(service.methods).find(([, value]) => value.endpointKey === key);
        if (!serviceEntry) {
            fail(`API_ENDPOINTS.${key} is not used by any OTPService method`);
        }
        const [serviceMethod, http] = serviceEntry;
        const call = calls[serviceMethod];
        if (!call) {
            fail(`OTPService.${serviceMethod}() is never called by the widget; cannot derive its payload`);
        }
        if (http.sendsJsonBody && !call.body.length) {
            fail(`OTPService.${serviceMethod}() sends a body but no request fields were found`);
        }
        return {
            key,
            serviceMethod,
            method: http.method,
            path: endpointPath,
            query: http.query,
            optionalQuery: http.optionalQuery,
            body: http.sendsJsonBody ? call.body : [],
            optionalBody: http.sendsJsonBody ? call.optionalBody : [],
            responseFieldsRead: /truecaller/i.test(key) ? constants.truecaller.responseFields : call.responseFields,
            calledFrom: call.calledFrom,
        };
    });
    Object.entries(service.methods).forEach(([serviceMethod, http]) => {
        if (!config.endpoints.some((endpoint) => endpoint.key === http.endpointKey)) {
            fail(`OTPService.${serviceMethod}() uses API_ENDPOINTS.${http.endpointKey}, which is not defined`);
        }
    });

    const contract = {
        schemaVersion: 1,
        generatedBy: 'tools/sync/generate.mjs',
        source: {
            repository: 'Walkover-Web-Solution/OTP-widget-web',
            branch: 'production-js',
            files: Object.values(SOURCE_FILES).sort(),
        },
        transport: {
            defaultApiUrlWhenEnvUnset: config.defaultApiUrl,
            defaultPathPrefix: config.defaultPathPrefix,
            fallbackApiUrl: config.fallbackApiUrl,
            fallbackCondition: service.fallbackCondition,
            fallbackIsSticky: service.fallbackIsSticky,
            headers: service.headers,
            credentials: service.credentials,
            httpErrorThrown: service.errorThrown,
            buildEnvVars: config.envVars,
            recaptchaEnterpriseScriptUrl: config.recaptchaEnterpriseScriptUrl,
        },
        endpoints,
        widgetProcessFields: extractWidgetProcessFields(sources),
        ...constants,
    };
    // Hash of the extracted contract, not of the source text: an edit that changes no API detail
    // (styling, texts, refactors) leaves the generated files untouched.
    contract.source.sourceHash = createHash('sha256').update(JSON.stringify(contract)).digest('hex').slice(0, 16);
    return contract;
}
