// Scenario tests for templates/msg91-otp-core.js. Everything here is MOCKED: a fake browser and
// a fake backend that only accepts requests found in the generated production contract.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANDROID_UA, IPHONE_UA, contract, corePath, createCore, createEnv, ok, widgetData } from './harness.mjs';

const { MSG91_ENVIRONMENTS, FALLBACK_API_URL, deriveSettings, resendOptions } = await import(corePath);

const CONFIG = 'GET /widget/getWidgetProcess';
const SEND = 'POST /widget/sendOtp';
const VERIFY = 'POST /widget/verifyOtp';
const RETRY = 'POST /widget/retryOtp';
const ONE_TAP = 'POST /widget/isOneTapAuthenticated';
const TC_SESSION = 'GET /widget/getTruecallerSession';
const TC_STATUS = 'GET /widget/truecallerStatus/{requestId}';

const config = (data) => ok({ data, status: 'success', hasError: false });
const sendOk = ok({ type: 'success', message: 'req-1' });
const hcaptchaOn = { captchaValidations: 1, widgetMeta: { captcha_type: 1 } };
const enterpriseOn = { captchaValidations: 1, widgetMeta: { captcha_type: 2, captcha_site_key: 'site-key-from-api' } };
const recaptchaOn = { captchaValidations: 1, widgetMeta: { captcha_type: 3 } };
const tcSessionOk = ok({ type: 'success', message: 'tc-req', redirection_url: 'truecallersdk://truesdk/web_verify?requestNonce=tc-req' });

// ---------- Captcha ----------

test('hCaptcha on: loads only hCaptcha, does not send until solved, then sends the token', async () => {
    const env = createEnv({ routes: { [CONFIG]: config(widgetData(hcaptchaOn)), [SEND]: sendOk } });
    const { core } = await createCore(env);
    await core.load();
    assert.equal(env.scripts.length, 1);
    assert.ok(env.scripts[0].startsWith(contract.captcha.scriptUrls[0]), 'hCaptcha script from the contract');
    assert.equal(core.getState().captcha.provider, 'hcaptcha');
    assert.equal(core.getState().captcha.mode, 'visible');
    assert.equal(env.captchaLog.hcaptchaRender[0].sitekey, MSG91_ENVIRONMENTS.test.hcaptchaSiteKey);
    assert.equal(env.captchaLog.hcaptchaRender[0].size, 'normal');

    const blocked = await core.send('+919999999999');
    assert.deepEqual(blocked, { sent: false, reason: 'captcha-pending' });
    assert.equal(env.callsTo('sendOtp').length, 0);
    assert.equal(core.getState().captcha.awaitingUser, true);

    env.solveHcaptcha('tok-1');
    await core.send('+919999999999');
    assert.deepEqual(env.callsTo('sendOtp')[0].body, { tokenAuth: 'test-token', widgetId: 'w1', identifier: '919999999999', token: 'tok-1' });
    assert.equal(core.getState().phase, 'code');
});

test('hCaptcha without a container runs invisibly on send (production headless behaviour)', async () => {
    const env = createEnv({ withContainer: false, routes: { [CONFIG]: config(widgetData(hcaptchaOn)), [SEND]: sendOk } });
    const { core } = await createCore(env);
    await core.load();
    assert.equal(env.captchaLog.hcaptchaRender[0].size, 'invisible');
    await core.send('919999999999');
    assert.equal(env.captchaLog.hcaptchaExecute, 1);
    assert.equal(env.callsTo('sendOtp')[0].body.token, 'hcaptcha-invisible-token');
});

test('reCAPTCHA Enterprise on: site key comes from the response, token from execute(action sendOtp)', async () => {
    const env = createEnv({ routes: { [CONFIG]: config(widgetData(enterpriseOn)), [SEND]: sendOk } });
    const { core } = await createCore(env);
    await core.load();
    assert.deepEqual(env.scripts, ['https://www.google.com/recaptcha/enterprise.js?render=site-key-from-api']);
    assert.equal(core.getState().captcha.provider, 'recaptcha-enterprise');
    await core.send('919999999999');
    assert.deepEqual(env.captchaLog.enterpriseExecute, [{ siteKey: 'site-key-from-api', action: contract.captcha.enterpriseAction }]);
    assert.equal(env.callsTo('sendOtp')[0].body.token, 'enterprise-token');
});

test('reCAPTCHA (captcha_type 3) on: visible box with the environment key', async () => {
    const env = createEnv({ routes: { [CONFIG]: config(widgetData(recaptchaOn)), [SEND]: sendOk } });
    const { core } = await createCore(env);
    await core.load();
    assert.deepEqual(env.scripts, ['https://www.google.com/recaptcha/api.js']);
    assert.equal(env.captchaLog.recaptchaRender[0].sitekey, MSG91_ENVIRONMENTS.test.recaptchaSiteKey);
    assert.equal((await core.send('919999999999')).reason, 'captcha-pending');
    env.solveRecaptcha('g-tok');
    await core.send('919999999999');
    assert.equal(env.callsTo('sendOtp')[0].body.token, 'g-tok');
});

test('switching hCaptcha -> Google reCAPTCHA in the dashboard: the same widget follows on next load', async () => {
    let current = widgetData(hcaptchaOn);
    const env = createEnv({ routes: { [CONFIG]: () => ({ json: { data: current } }), [SEND]: sendOk } });
    const { core } = await createCore(env);
    await core.load();
    assert.equal(core.getState().captcha.provider, 'hcaptcha');
    env.solveHcaptcha('old-hcaptcha-token');

    current = widgetData(enterpriseOn); // dashboard change, no code change
    await core.load();
    assert.equal(core.getState().captcha.provider, 'recaptcha-enterprise');
    assert.deepEqual(env.container.children, [], 'old captcha box removed');
    await core.send('919999999999');
    assert.equal(env.callsTo('sendOtp')[0].body.token, 'enterprise-token', 'stale hCaptcha token must not be sent');
    assert.equal(env.captchaLog.hcaptchaRender.length, 1, 'hCaptcha not rendered again');

    current = widgetData(recaptchaOn);
    await core.load();
    assert.equal(core.getState().captcha.provider, 'recaptcha');
    assert.equal(env.captchaLog.recaptchaRender.length, 1);
    await core.load(); // same provider again: must render into a new element, not the used one
    assert.equal(env.captchaLog.recaptchaRender.length, 2);
    assert.notEqual(env.captchaLog.recaptchaRender[0].target, env.captchaLog.recaptchaRender[1].target);
    assert.equal(env.container.children.length, 1);

    current = widgetData(); // captcha turned off
    await core.load();
    assert.equal(core.getState().captcha.provider, 'none');
    await core.send('919999999998');
    assert.equal('token' in env.callsTo('sendOtp')[1].body, false);
});

test('captcha is reset after a failed send', async () => {
    const env = createEnv({ routes: { [CONFIG]: config(widgetData(hcaptchaOn)), [SEND]: ok({ type: 'error', message: 'Invalid Captcha Token.' }) } });
    const { core, events } = await createCore(env);
    await core.load();
    env.solveHcaptcha();
    assert.equal((await core.send('919999999999')).sent, false);
    assert.equal(core.getState().error, 'Invalid Captcha Token.');
    assert.deepEqual(env.captchaLog.resets, ['hcaptcha:h0']);
    assert.deepEqual(events.failure, [{ type: 'error', message: 'Invalid Captcha Token.' }]);
    assert.equal(core.getState().phase, 'identifier');
});

// ---------- Truecaller ----------

test('Truecaller off: no Truecaller request, even on Android', async () => {
    const env = createEnv({ userAgent: ANDROID_UA, routes: { [CONFIG]: config(widgetData({ truecaller: 0 })) } });
    const { core } = await createCore(env);
    await core.load();
    assert.equal(env.callsTo('Truecaller').length + env.callsTo('truecaller').length, 0);
    assert.equal(core.getState().truecaller.status, 'disabled');
    assert.equal(core.getState().phase, 'identifier');
});

test('Truecaller on (Android): session, deeplink, status polling, verified token to success', async () => {
    const statuses = [{ status: 'pending' }, { status: 'processing' }, { status: 'verified', message: 'eyJ.truecaller.jwt' }];
    const env = createEnv({
        userAgent: ANDROID_UA,
        routes: {
            [CONFIG]: config(widgetData({ truecaller: 1 })),
            [TC_SESSION]: tcSessionOk,
            [TC_STATUS]: () => ({ json: statuses.shift() || { status: 'pending' } }),
        },
    });
    const { core, events } = await createCore(env, { identifier: '+919999999999' });
    await core.load();
    await env.flush();
    const session = new URL(env.callsTo('getTruecallerSession')[0].url);
    assert.equal(session.searchParams.get('widgetId'), 'w1');
    assert.equal(session.searchParams.get('isMobileSdk'), '1');
    assert.equal(session.searchParams.get('identifier'), '919999999999');
    assert.deepEqual(env.window.location.opened, ['truecallersdk://truesdk/web_verify?requestNonce=tc-req']);
    assert.equal(core.getState().phase, 'truecaller');
    assert.equal(core.getState().truecaller.status, 'in-progress');
    assert.equal(env.callsTo('sendOtp').length, 0, 'prefilled identifier is not auto-sent while Truecaller runs');

    await env.advance(2000);
    assert.ok(env.callsTo('/widget/truecallerStatus/tc-req').length >= 3);
    assert.deepEqual(events.success, [{ token: 'eyJ.truecaller.jwt', message: 'eyJ.truecaller.jwt', mobile: '919999999999' }]);
    assert.equal(core.getState().truecaller.status, 'verified');
    assert.equal(core.getState().phase, 'verified');
    assert.equal(env.activeTimers(), 0, 'polling stopped');
});

test('Truecaller on: rejected status falls back to manual OTP and never reports success', async () => {
    const env = createEnv({
        userAgent: ANDROID_UA,
        routes: { [CONFIG]: config(widgetData({ truecaller: 1 })), [TC_SESSION]: tcSessionOk, [TC_STATUS]: ok({ status: 'user_rejected' }) },
    });
    const { core, events } = await createCore(env);
    await core.load();
    await env.flush();
    assert.equal(core.getState().truecaller.status, 'fallback');
    assert.equal(core.getState().phase, 'identifier');
    assert.deepEqual(events.success, []);
    assert.equal(env.activeTimers(), 0);
});

test('Truecaller on: still pending after the poll window -> one last check, then manual OTP', async () => {
    const env = createEnv({
        userAgent: ANDROID_UA,
        routes: { [CONFIG]: config(widgetData({ truecaller: 1 })), [TC_SESSION]: tcSessionOk, [TC_STATUS]: ok({ status: 'pending' }) },
    });
    const { core, events } = await createCore(env);
    await core.load();
    await env.advance(contract.truecaller.TRUECALLER_POLL_DURATION_MS - 500);
    assert.equal(core.getState().truecaller.status, 'in-progress');
    await env.advance(1000);
    assert.equal(core.getState().truecaller.status, 'fallback');
    assert.deepEqual(events.success, []);
});

test('Truecaller on: session API failure or missing deeplink falls back, no fake verification', async () => {
    for (const session of [() => ({ status: 500, json: { message: 'down' } }), ok({ type: 'success', message: 'x' }), ok({ type: 'error', message: 'no' })]) {
        const env = createEnv({
            userAgent: ANDROID_UA,
            routes: { [CONFIG]: config(widgetData({ truecaller: 1 })), [TC_SESSION]: session },
        });
        const { core, events } = await createCore(env, { fallbackApiUrl: MSG91_ENVIRONMENTS.test.apiUrl });
        await core.load();
        await env.flush();
        assert.equal(core.getState().truecaller.status, 'fallback');
        assert.deepEqual(env.window.location.opened, []);
        assert.deepEqual(events.success, []);
    }
});

test('Truecaller on but device cannot run it (desktop, iPhone): not started, OTP form shown', async () => {
    for (const userAgent of [undefined, IPHONE_UA]) {
        const env = createEnv({ userAgent, routes: { [CONFIG]: config(widgetData({ truecaller: 1 })), [SEND]: sendOk } });
        const { core } = await createCore(env, { identifier: '919999999999' });
        await core.load();
        await env.flush();
        assert.equal(env.callsTo('getTruecallerSession').length, 0);
        assert.equal(core.getState().truecaller.status, 'not-applicable');
        assert.equal(env.callsTo('sendOtp').length, 1, 'prefilled identifier auto-sent as production does');
    }
});

test('switching Truecaller off -> on in the dashboard: the same widget runs the real flow on next load', async () => {
    let current = widgetData({ truecaller: 0 });
    const env = createEnv({
        userAgent: ANDROID_UA,
        routes: {
            [CONFIG]: () => ({ json: { data: current } }),
            [TC_SESSION]: tcSessionOk,
            [TC_STATUS]: ok({ status: 'success', message: 'eyJ.jwt' }),
        },
    });
    const { core, events } = await createCore(env);
    await core.load();
    assert.equal(env.callsTo('getTruecallerSession').length, 0);

    current = widgetData({ truecaller: 1 });
    await core.load();
    await env.flush();
    assert.equal(env.callsTo('getTruecallerSession').length, 1);
    assert.equal(events.success[0].token, 'eyJ.jwt');
});

// ---------- Settings from getWidgetProcess ----------

test('OTP length and other settings follow the response on every load', async () => {
    let current = widgetData({ otpLength: 4, retryTime: 10, retryCount: 2 });
    const env = createEnv({ routes: { [CONFIG]: () => ({ json: { data: current } }) } });
    const { core } = await createCore(env);
    assert.equal((await core.load()).settings.otpLength, 4);
    current = widgetData({ otpLength: 6, retryTime: 45, retryCount: 5, processType: { value: '3' }, verificationType: '2' });
    const { settings } = await core.load();
    assert.equal(settings.otpLength, 6);
    assert.equal(settings.retryTime, 45);
    assert.equal(settings.retryCount, 5);
    assert.deepEqual([settings.showMobile, settings.showEmail, settings.defaultMethod], [false, true, 'email']);
    assert.equal(settings.isMagicLink, true);
    assert.equal(env.callsTo('getWidgetProcess').length, 2, 'settings are fetched on every load, never cached');
});

test('deriveSettings: defaults and every mapped field', () => {
    const d = contract.defaults;
    const empty = deriveSettings({});
    assert.equal(empty.otpLength, d.otpLength);
    assert.equal(empty.retryTime, d.retryTimeSeconds);
    assert.equal(empty.retryCount, d.retryCount);
    assert.deepEqual([empty.showMobile, empty.showEmail], [true, true]);
    assert.equal(empty.captchaProvider, 'none');
    assert.equal(empty.truecallerEnabled, false);
    assert.equal(empty.defaultCountry, 'in');
    assert.equal(deriveSettings({ retryCount: 0 }).retryCount, 0, 'retryCount 0 is respected (?? not ||)');
    assert.equal(deriveSettings({ processType: { value: '2' } }).showEmail, false);
    assert.equal(deriveSettings({ processType: { value: '1' } }, { hideMethod: 'mobile' }).defaultMethod, 'email');
    assert.equal(deriveSettings({ processType: { value: '2' } }, { hideMethod: 'mobile' }).showMobile, true, 'hideMethod cannot hide the only method');
    assert.equal(deriveSettings({ captchaValidations: 0, widgetMeta: { captcha_type: 1 } }).captchaProvider, 'none');
    assert.equal(deriveSettings({ captchaValidations: 1, widgetMeta: { captcha_type: 9 } }).captchaProvider, 'unsupported');
    assert.equal(deriveSettings({ truecaller: '1' }).truecallerEnabled, true);
    assert.equal(deriveSettings({ iFrame: 0 }, { inIframe: true }).uiAllowed, false);
    assert.equal(deriveSettings({ iFrame: 1 }, { inIframe: true }).uiAllowed, true);
    assert.equal(deriveSettings({ defaultCountry: { iso2: 'us' } }).defaultCountry, 'us');
    assert.equal(deriveSettings({ oneTapVerification: 1 }).oneTapVerification, true);
});

test('resendOptions: channels come from processes, split by method, single link for widgetType 1', () => {
    const data = widgetData();
    assert.deepEqual(resendOptions(data, 'mobile'), [
        { channel: '11', name: 'SMS' }, { channel: '12', name: 'WHATSAPP' }, { channel: '4', name: 'CALL' },
    ]);
    assert.deepEqual(resendOptions(data, 'email'), [{ channel: '3', name: 'EMAIL' }]);
    assert.deepEqual(resendOptions(widgetData({ widgetType: { value: '1' } }), 'mobile'), [{ channel: null, name: 'CALL' }]);
    assert.deepEqual(resendOptions(widgetData({ processes: [] }), 'mobile'), []);
});

// ---------- Send / verify / resend / timer ----------

async function atCodeStep(routes = {}, overrides = {}, options = {}) {
    const env = createEnv({ routes: { [CONFIG]: config(widgetData(overrides)), [SEND]: sendOk, ...routes } });
    const made = await createCore(env, options);
    await made.core.load();
    await made.core.send('+919999999999');
    return { env, ...made };
}

test('verify success: request carries reqId from send, success payload is the API response', async () => {
    const { env, core, events } = await atCodeStep({ [VERIFY]: ok({ type: 'success', message: 'eyJ.access.token' }) });
    assert.equal(core.getState().requestId, 'req-1');
    assert.deepEqual(await core.verify('1234'), { verified: true });
    assert.deepEqual(env.callsTo('verifyOtp')[0].body, { tokenAuth: 'test-token', widgetId: 'w1', otp: '1234', reqId: 'req-1' });
    assert.deepEqual(events.success, [{ type: 'success', message: 'eyJ.access.token' }]);
    assert.equal(core.getState().phase, 'verified');
    assert.equal(env.activeTimers(), 0);
});

test('verify failure: HTTP 200 with type error and HTTP 4xx are both failures, never success', async () => {
    const asBody = await atCodeStep({ [VERIFY]: ok({ type: 'error', message: 'otp not match' }) });
    assert.equal((await asBody.core.verify('0000')).verified, false);
    assert.equal(asBody.core.getState().error, 'otp not match');
    assert.equal(asBody.core.getState().phase, 'code');
    assert.deepEqual(asBody.events.success, []);
    assert.deepEqual(asBody.events.failure, [{ type: 'error', message: 'otp not match' }]);

    const asHttp = await atCodeStep({ [VERIFY]: () => ({ status: 400, json: { message: 'Invalid OTP', code: 703 } }) });
    await asHttp.core.verify('0000');
    assert.equal(asHttp.core.getState().error, 'Invalid OTP');
    assert.equal(asHttp.events.failure[0].status, 400);
    assert.equal(asHttp.env.callsTo('verifyOtp').length, 1, '4xx is not retried on the backup host');
    assert.deepEqual(asHttp.events.success, []);
});

test('verify limit (code 704): verify locked and resend hidden', async () => {
    const { core, env } = await atCodeStep({ [VERIFY]: ok({ type: 'error', message: 'limit', code: contract.verifyLimitCode }) });
    await core.verify('0000');
    assert.equal(core.getState().verifyLocked, true);
    assert.equal(core.getState().resend.hidden, true);
    assert.deepEqual(await core.verify('1111'), { verified: false, reason: 'locked' });
    assert.equal(env.callsTo('verifyOtp').length, 1);
});

test('resend timer counts down from retryTime, then offers the configured channels', async () => {
    const { core, env } = await atCodeStep({}, { retryTime: 3 });
    assert.equal(core.getState().resend.secondsLeft, 3);
    assert.deepEqual(core.getState().resend.options, []);
    await env.advance(2000);
    assert.equal(core.getState().resend.secondsLeft, 1);
    await env.advance(1000);
    assert.deepEqual(core.getState().resend.options.map((o) => o.name), ['SMS', 'WHATSAPP', 'CALL']);
});

test('resend: sends the chosen channel, restarts the timer, stops at retryCount', async () => {
    const { core, env } = await atCodeStep({ [RETRY]: ok({ type: 'success', message: 'retry send' }) }, { retryTime: 2, retryCount: 2 });
    await env.advance(2000);
    assert.deepEqual(await core.retry('12'), { resent: true });
    assert.deepEqual(env.callsTo('retryOtp')[0].body, { tokenAuth: 'test-token', widgetId: 'w1', reqId: 'req-1', retryChannel: '12' });
    assert.equal(core.getState().resend.secondsLeft, 2, 'timer restarted');
    await env.advance(2000);
    await core.retry('11');
    assert.equal(core.getState().resend.hidden, true, 'limit reached after retryCount resends');
    assert.equal((await core.retry('11')).resent, false);
    assert.equal(core.getState().error, 'Retry limit reached');
    assert.equal(env.callsTo('retryOtp').length, 2);
});

test('resend for widgetType 1 sends retryChannel null and no requestVariables', async () => {
    const { core, env } = await atCodeStep({ [RETRY]: ok({ type: 'success' }) }, { widgetType: { value: '1' }, retryTime: 1 }, { requestVariables: { name: 'A' } });
    assert.equal('requestVariables' in env.callsTo('sendOtp')[0].body, false);
    await env.advance(1000);
    await core.retry(core.getState().resend.options[0].channel);
    assert.equal(env.callsTo('retryOtp')[0].body.retryChannel, null);
});

test('requestVariables are sent for widgetType 2', async () => {
    const { env } = await atCodeStep({}, {}, { requestVariables: { name: 'A' } });
    assert.deepEqual(env.callsTo('sendOtp')[0].body.requestVariables, { name: 'A' });
});

test('resend error "already verified" hides resend; API error message is shown', async () => {
    const { core } = await atCodeStep({ [RETRY]: () => ({ status: 400, json: { message: 'Mobile already verified' } }) });
    assert.equal((await core.retry('11')).resent, false);
    assert.equal(core.getState().resend.hidden, true);
    assert.equal(core.getState().error, 'Mobile already verified');
});

test('email identifier is sent unchanged and resend offers the email channel', async () => {
    const env = createEnv({ routes: { [CONFIG]: config(widgetData({ retryTime: 1 })), [SEND]: sendOk } });
    const { core } = await createCore(env);
    await core.load();
    await core.send('user@example.com');
    assert.equal(env.callsTo('sendOtp')[0].body.identifier, 'user@example.com');
    await env.advance(1000);
    assert.deepEqual(core.getState().resend.options, [{ channel: '3', name: 'EMAIL' }]);
});

test('invisible verification: send response with access-token finishes without a code step', async () => {
    const env = createEnv({ routes: { [CONFIG]: config(widgetData()), [SEND]: ok({ type: 'success', message: 'ref-9', invisibleVerified: true, 'access-token': 'eyJ.t' }) } });
    const { core, events } = await createCore(env);
    await core.load();
    assert.deepEqual(await core.send('919999999999'), { sent: true, verified: true });
    assert.equal(events.success[0].message, 'eyJ.t');
    assert.equal(events.success[0].referenceId, 'ref-9');
});

test('WhatsApp one-tap: polls every 2 s while pending, token finishes, expiry fails', async () => {
    const answers = [{ type: 'success', message: 'Verification Pending', verified: false }, { type: 'success', message: 'Verification Pending', verified: false }, { type: 'success', message: 'eyJ.onetap', verified: true }];
    const done = await atCodeStep({ [ONE_TAP]: () => ({ json: answers.shift() }) }, { oneTapVerification: 1 });
    assert.deepEqual(done.env.callsTo('isOneTapAuthenticated')[0].body, { requestId: 'req-1', tokenAuth: 'test-token' });
    await done.env.advance(contract.oneTapPollIntervalMs * 2);
    assert.deepEqual(done.events.success, ['eyJ.onetap']);

    const expired = await atCodeStep({ [ONE_TAP]: ok({ type: 'success', message: 'Verification Expired', verified: false }) }, { oneTapVerification: 1 });
    await expired.env.flush();
    assert.deepEqual(expired.events.failure, ['Verification Expired']);
    assert.deepEqual(expired.events.success, []);
    assert.equal(expired.core.getState().phase, 'closed');
});

test('magic link: close after a send reports magicLinkSent', async () => {
    const { core, events } = await atCodeStep({}, { verificationType: '2' });
    core.close();
    assert.deepEqual(events.failure.at(-1), { code: 0, closeByUser: true, magicLinkSent: true, message: 'Magic Link Sent.' });
});

test('prefilled identifier is auto-sent only when it matches processType', async () => {
    const emailOnly = createEnv({ routes: { [CONFIG]: config(widgetData({ processType: { value: '3' } })), [SEND]: sendOk } });
    await (await createCore(emailOnly, { identifier: '919999999999' })).core.load();
    assert.equal(emailOnly.callsTo('sendOtp').length, 0);
    const both = createEnv({ routes: { [CONFIG]: config(widgetData()), [SEND]: sendOk } });
    await (await createCore(both, { identifier: 'a@b.co' })).core.load();
    await both.flush();
    assert.equal(both.callsTo('sendOtp').length, 1);
});

// ---------- API errors and invalid configuration ----------

test('getWidgetProcess rejects the widget (wrong environment, 401 body): error state, failure reported', async () => {
    const env = createEnv({ routes: { [CONFIG]: ok({ message: 'AuthenticationFailure', type: 'error', code: '401' }) } });
    const { core, events } = await createCore(env);
    const state = await core.load();
    assert.equal(state.phase, 'load-error');
    assert.equal(state.error, 'Failed to load widget. Please try again.');
    assert.equal(state.settings, null);
    assert.deepEqual(events.failure, [{ message: 'AuthenticationFailure', type: 'error', code: '401' }]);
    await assert.rejects(() => core.send('919999999999'), /load\(\)/);
});

test('network failure or 5xx: the same request is retried once on the backup host, which then stays', async () => {
    const env = createEnv({
        routes: {
            [CONFIG]: (call) => {
                if (call.host !== new URL(FALLBACK_API_URL).origin) {
                    throw new TypeError('Failed to fetch');
                }
                return { json: { data: widgetData() } };
            },
            [SEND]: sendOk,
        },
    });
    const { core } = await createCore(env);
    assert.equal((await core.load()).phase, 'identifier');
    assert.deepEqual(env.callsTo('getWidgetProcess').map((c) => c.url), [
        `${MSG91_ENVIRONMENTS.test.apiUrl}/widget/getWidgetProcess?widgetId=w1`,
        `${FALLBACK_API_URL}/widget/getWidgetProcess?widgetId=w1`,
    ]);
    assert.equal(FALLBACK_API_URL, contract.transport.fallbackApiUrl);
    await core.send('919999999999');
    assert.ok(env.callsTo('sendOtp')[0].url.startsWith(FALLBACK_API_URL), 'later calls stay on the backup host');
});

test('primary and backup both failing surfaces the error; nothing is faked', async () => {
    const env = createEnv({ routes: { [CONFIG]: () => ({ status: 503, json: { message: 'Service Unavailable' } }) } });
    const { core, events } = await createCore(env);
    const state = await core.load();
    assert.equal(env.callsTo('getWidgetProcess').length, 2);
    assert.equal(state.phase, 'load-error');
    assert.equal(events.failure[0].status, 503);
    assert.deepEqual(events.success, []);
});

test('non-JSON response is an error, not a success', async () => {
    const { core, events } = await atCodeStep({ [VERIFY]: () => ({ notJson: true }) });
    assert.equal((await core.verify('1234')).verified, false);
    assert.match(core.getState().error, /JSON/);
    assert.deepEqual(events.success, []);
});

test('invalid configuration: unknown captcha_type warns and sends without a token (as production)', async () => {
    const env = createEnv({ routes: { [CONFIG]: config(widgetData({ captchaValidations: 1, widgetMeta: { captcha_type: 9 } })), [SEND]: sendOk } });
    const { core } = await createCore(env);
    const state = await core.load();
    assert.deepEqual(env.scripts, []);
    assert.equal(state.captcha.provider, 'unsupported');
    assert.match(state.warnings[0], /captcha_type 9/);
    await core.send('919999999999');
    assert.equal('token' in env.callsTo('sendOtp')[0].body, false);
});

test('invalid configuration: visible reCAPTCHA with no container fails the load instead of hanging', async () => {
    const env = createEnv({ withContainer: false, routes: { [CONFIG]: config(widgetData(recaptchaOn)) } });
    const { core, events } = await createCore(env);
    assert.equal((await core.load()).phase, 'load-error');
    assert.match(events.failure[0].message, /captchaContainer is required/);
});

test('missing required options throw the same messages as initSendOTP', async () => {
    const { createOtpWidgetCore } = await import(corePath);
    assert.throws(() => createOtpWidgetCore({ widgetId: 'w' }), /Token is missing!/);
    assert.throws(() => createOtpWidgetCore({ tokenAuth: 't' }), /Widget Id is missing!/);
    assert.throws(() => createOtpWidgetCore({ tokenAuth: 't', widgetId: 'w' }), /success callback function missing/);
    assert.throws(() => createOtpWidgetCore({ tokenAuth: 't', widgetId: 'w', onSuccess() {}, environment: 'staging' }), /Unknown environment/);
});

test('close and destroy stop every timer', async () => {
    const { core, env, events } = await atCodeStep();
    assert.ok(env.activeTimers() > 0);
    core.close();
    assert.equal(env.activeTimers(), 0);
    assert.equal(events.failure.at(-1).closeByUser, true);
});

test('the core used every endpoint of the production contract across this suite', async () => {
    const source = (await import('node:fs')).readFileSync(corePath, 'utf8');
    contract.endpoints.forEach((endpoint) => {
        assert.ok(source.includes(endpoint.path.replace(/\{\w+\}/, '')), `core does not implement ${endpoint.method} ${endpoint.path}`);
    });
});

test('Truecaller inside an iframe: deeplink is posted to the parent, and the parent listener opens it', async () => {
    const env = createEnv({
        userAgent: ANDROID_UA,
        routes: { [CONFIG]: config(widgetData({ truecaller: 1, iFrame: 1 })), [TC_SESSION]: tcSessionOk, [TC_STATUS]: ok({ status: 'pending' }) },
    });
    const posted = [];
    env.window.parent = { postMessage: (message, target) => posted.push({ message, target }) };
    env.window.top = { location: {} };
    const { core } = await createCore(env);
    await core.load();
    await env.flush();
    assert.deepEqual(posted[0].message, {
        type: contract.truecaller.TRUECALLER_POST_MESSAGE_TYPE,
        deeplink: 'truecallersdk://truesdk/web_verify?requestNonce=tc-req',
        source: 'msg91-otp-widget',
    });
    assert.equal(env.window.top.location.href, posted[0].message.deeplink);
    core.destroy();

    const { installTruecallerParentListener } = await import(corePath);
    const handlers = [];
    const top = { location: { opened: [], assign(url) { this.opened.push(url); } }, addEventListener: (type, fn) => handlers.push(fn) };
    top.self = top;
    top.top = top;
    installTruecallerParentListener(top);
    installTruecallerParentListener(top);
    assert.equal(handlers.length, 1, 'installed once');
    handlers[0]({ data: posted[0].message });
    handlers[0]({ data: { type: contract.truecaller.TRUECALLER_POST_MESSAGE_TYPE, deeplink: 'https://evil.example/' } });
    handlers[0]({ data: { type: 'other', deeplink: 'truecallersdk://x' } });
    assert.deepEqual(top.location.opened, ['truecallersdk://truesdk/web_verify?requestNonce=tc-req'], 'only Truecaller deeplinks are opened');
});

test('iFrame off inside an iframe: UI is not allowed, flow still works', async () => {
    const env = createEnv({ routes: { [CONFIG]: config(widgetData({ iFrame: 0 })), [SEND]: sendOk } });
    env.window.parent = { postMessage() {} };
    const { core } = await createCore(env);
    assert.equal((await core.load()).settings.uiAllowed, false);
    assert.equal((await core.send('919999999999')).sent, true);
});
