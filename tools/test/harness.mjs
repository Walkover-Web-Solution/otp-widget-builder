// A fake browser and a fake MSG91 backend for testing templates/msg91-otp-core.js in Node.
// The backend refuses any request that is not in the generated contract, so a test run also
// proves the core calls nothing that production does not call.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { GENERATED_DIR, SKILL_ROOT } from '../sync/paths.mjs';

export const contract = JSON.parse(readFileSync(path.join(SKILL_ROOT, GENERATED_DIR, 'contract.json'), 'utf8'));
export const corePath = path.join(SKILL_ROOT, 'templates/msg91-otp-core.js');

export const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36';
export const DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0 Safari/537.36';
export const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';

// Shape of a real test-environment getWidgetProcess response (values replaced).
export function widgetData(overrides = {}) {
    return {
        widgetId: 'w1',
        widgetType: { value: '2', name: 'Custom' },
        processType: { value: '1', name: 'BOTH' },
        otpLength: 4,
        companyId: 1,
        truecaller: 0,
        captchaValidations: 0,
        retryTime: 10,
        retryCount: 2,
        iFrame: 1,
        defaultCountry: [],
        verificationType: '1',
        widgetMeta: {},
        oneTapVerification: null,
        processes: [
            { processVia: { value: '2', name: 'MOBILE' }, channel: { value: '11', name: 'SMS' } },
            { processVia: { value: '3', name: 'EMAIL' }, channel: { value: '3', name: 'EMAIL' } },
            { processVia: { value: '5', name: 'RETRY' }, channel: { value: '11', name: 'SMS' } },
            { processVia: { value: '5', name: 'RETRY' }, channel: { value: '12', name: 'WHATSAPP' } },
            { processVia: { value: '5', name: 'RETRY' }, channel: { value: '4', name: 'VOICE' } },
            { processVia: { value: '5', name: 'RETRY' }, channel: { value: '3', name: 'EMAIL' } },
        ],
        ...overrides,
    };
}

function matchEndpoint(method, pathname) {
    return contract.endpoints.find((endpoint) => {
        const pattern = new RegExp(`^${endpoint.path.replace(/\{\w+\}/g, '[^/]+')}$`);
        return endpoint.method === method && pattern.test(pathname);
    });
}

function assertInContract(call) {
    const url = new URL(call.url);
    const pathname = url.pathname.replace(/^\/api\/v5/, '');
    const endpoint = matchEndpoint(call.method, pathname);
    assert.ok(endpoint, `request not in the production contract: ${call.method} ${pathname}`);
    const allowedQuery = [...endpoint.query, ...endpoint.optionalQuery];
    [...url.searchParams.keys()].forEach((key) => assert.ok(allowedQuery.includes(key), `query "${key}" not in contract for ${pathname}`));
    endpoint.query.forEach((key) => assert.ok(url.searchParams.has(key), `query "${key}" missing for ${pathname}`));
    if (call.body) {
        const allowedBody = [...endpoint.body, ...endpoint.optionalBody];
        Object.keys(call.body).forEach((key) => assert.ok(allowedBody.includes(key), `body field "${key}" not in contract for ${pathname}`));
        endpoint.body.forEach((key) => assert.ok(key in call.body, `body field "${key}" missing for ${pathname}`));
    }
    Object.entries(contract.transport.headers).forEach(([name, value]) => {
        assert.ok(name in call.headers, `header "${name}" missing`);
        if (!value.startsWith('<')) {
            assert.equal(call.headers[name], value);
        }
    });
    assert.equal(call.credentials, contract.transport.credentials);
    return endpoint;
}

// routes: { 'GET /widget/getWidgetProcess': (call) => ({ status?, json }) | throws for a network error }
export function createEnv({ userAgent = DESKTOP_UA, routes = {}, withContainer = true, screen = { width: 1440, height: 900 } } = {}) {
    const calls = [];
    const scripts = [];
    const timers = new Map();
    let timerId = 0;
    let now = 0;
    const listeners = {};
    const captchaLog = { hcaptchaRender: [], hcaptchaExecute: 0, enterpriseExecute: [], recaptchaRender: [], resets: [] };
    let hcaptchaCallbacks = null;
    let recaptchaCallbacks = null;

    const window = {
        location: { hostname: 'shop.example', opened: [], assign(url) { this.opened.push(url); } },
        matchMedia: () => ({ matches: false }),
        addEventListener: () => {},
    };
    window.self = window;
    window.top = window;
    window.parent = window;

    const container = withContainer
        ? { children: ['stale'], replaceChildren() { this.children = []; }, appendChild(child) { this.children.push(child); return child; } }
        : null;

    const document = {
        visibilityState: 'visible',
        head: {
            appendChild(script) {
                scripts.push(script.src);
                queueMicrotask(() => {
                    if (script.src.startsWith('https://js.hcaptcha.com/')) {
                        window.hcaptcha = {
                            render(target, options) {
                                captchaLog.hcaptchaRender.push({ target, sitekey: options.sitekey, size: options.size });
                                hcaptchaCallbacks = options;
                                return 'h0';
                            },
                            execute: async () => {
                                captchaLog.hcaptchaExecute += 1;
                                return { response: 'hcaptcha-invisible-token' };
                            },
                            reset: (id) => captchaLog.resets.push(`hcaptcha:${id}`),
                        };
                    } else if (script.src.includes('/recaptcha/enterprise.js')) {
                        window.grecaptcha = {
                            ...window.grecaptcha,
                            enterprise: {
                                ready: (fn) => fn(),
                                execute: async (siteKey, options) => {
                                    captchaLog.enterpriseExecute.push({ siteKey, action: options.action });
                                    return 'enterprise-token';
                                },
                            },
                        };
                    } else if (script.src === 'https://www.google.com/recaptcha/api.js') {
                        window.grecaptcha = {
                            ...window.grecaptcha,
                            ready: (fn) => fn(),
                            render(target, options) {
                                captchaLog.recaptchaRender.push({ target, sitekey: options.sitekey });
                                recaptchaCallbacks = options;
                                return 0;
                            },
                            reset: (id) => captchaLog.resets.push(`recaptcha:${id}`),
                        };
                    }
                    if (script.failToLoad) {
                        script.onerror();
                    } else {
                        script.onload();
                    }
                });
            },
        },
        body: { appendChild: () => {} },
        createElement: () => ({ remove() {} }),
        addEventListener(type, fn) {
            (listeners[type] ??= new Set()).add(fn);
        },
        removeEventListener(type, fn) {
            listeners[type]?.delete(fn);
        },
    };

    async function fetch(url, init) {
        const call = {
            url,
            method: init.method,
            headers: init.headers,
            credentials: init.credentials,
            body: init.body ? JSON.parse(init.body) : null,
            host: new URL(url).origin,
        };
        calls.push(call);
        const endpoint = assertInContract(call);
        const handler = routes[`${endpoint.method} ${endpoint.path}`];
        assert.ok(handler, `no test route for ${endpoint.method} ${endpoint.path}`);
        const result = await handler(call); // a handler may throw to simulate a network failure
        const status = result.status ?? 200;
        return {
            ok: status >= 200 && status < 300,
            status,
            json: async () => {
                if (result.notJson) {
                    throw new SyntaxError('Unexpected token < in JSON');
                }
                return result.json;
            },
        };
    }

    const deps = {
        fetch,
        window,
        document,
        navigator: { userAgent, maxTouchPoints: /Android|iPhone/.test(userAgent) ? 5 : 0, platform: 'x' },
        screen,
        setInterval(fn, ms) {
            timers.set(++timerId, { fn, ms, next: now + ms, repeat: true });
            return timerId;
        },
        setTimeout(fn, ms) {
            timers.set(++timerId, { fn, ms, next: now + ms, repeat: false });
            return timerId;
        },
        clearInterval: (id) => timers.delete(id),
        clearTimeout: (id) => timers.delete(id),
    };

    const flush = async () => {
        for (let i = 0; i < 20; i += 1) {
            await new Promise((resolve) => setImmediate(resolve));
        }
    };

    // Advances the fake clock one timer at a time, letting promises settle in between.
    async function advance(ms) {
        await flush(); // let pending requests register their timers first
        const end = now + ms;
        for (;;) {
            const due = [...timers.entries()].filter(([, t]) => t.next <= end).sort((a, b) => a[1].next - b[1].next)[0];
            if (!due) {
                break;
            }
            const [id, timer] = due;
            now = timer.next;
            if (timer.repeat) {
                timer.next += timer.ms;
            } else {
                timers.delete(id);
            }
            timer.fn();
            await flush();
        }
        now = end;
        await flush();
    }

    return {
        deps,
        calls,
        scripts,
        captchaLog,
        window,
        container,
        flush,
        advance,
        activeTimers: () => timers.size,
        callsTo: (pathPart) => calls.filter((call) => call.url.includes(pathPart)),
        solveHcaptcha: (token = 'hcaptcha-token') => hcaptchaCallbacks.callback(token),
        solveRecaptcha: (token = 'recaptcha-token') => recaptchaCallbacks.callback(token),
        setVisibility(value) {
            document.visibilityState = value;
            listeners.visibilitychange?.forEach((fn) => fn());
        },
    };
}

export async function createCore(env, options = {}) {
    const { createOtpWidgetCore } = await import(corePath);
    const events = { success: [], failure: [], states: [] };
    const core = createOtpWidgetCore({
        widgetId: 'w1',
        tokenAuth: 'test-token',
        environment: 'test',
        captchaContainer: env.container,
        onSuccess: (payload) => events.success.push(payload),
        onFailure: (payload) => events.failure.push(payload),
        onChange: (state) => events.states.push(state),
        deps: env.deps,
        ...options,
    });
    return { core, events };
}

export const ok = (json) => () => ({ json });
