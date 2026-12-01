// MSG91 OTP widget core: the flow of the production widget (core-js/src, branch production-js)
// without any UI. Framework-neutral, no dependencies. Copy it into the project; the user's own UI
// calls its methods and reads its state (references/ui-contract.md).
//
// The one rule this file exists for: nothing about a widget's dashboard settings is decided when
// the widget is generated. load() fetches widget/getWidgetProcess every time and the captcha
// provider, Truecaller, OTP length, channels, resend timer and limits all come from that response.
//
// Endpoints, payloads and response fields are the ones in references/generated/api-contract.md.
// Do not add one that is not there.

export const MSG91_ENVIRONMENTS = {
    production: {
        apiUrl: 'https://control.msg91.com/api/v5',
        hcaptchaSiteKey: '3866024a-1680-4e12-b4e0-ff3625c661d0',
        recaptchaSiteKey: '6LclMHEnAAAAAO3evidQfC39Uz7_tLFpKni0pDuT',
    },
    test: {
        apiUrl: 'https://test.msg91.com/api/v5',
        hcaptchaSiteKey: '05b5722e-9b2d-4c53-82bc-5b2609dddd0c',
        recaptchaSiteKey: '6Lf5J3EnAAAAAHhdnO-nhjN9U4mZxRtObpmVZLZ1',
    },
};

export const FALLBACK_API_URL = 'https://msg91backup.phone91.com/api/v5';

// recaptchacompat=off: without it hCaptcha defines a partial window.grecaptcha, and a later switch
// to Google reCAPTCHA on the same page finds that object instead of loading Google's script.
const HCAPTCHA_SCRIPT = 'https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off';
const RECAPTCHA_SCRIPT = 'https://www.google.com/recaptcha/api.js';
const RECAPTCHA_ENTERPRISE_SCRIPT = 'https://www.google.com/recaptcha/enterprise.js?render=:siteKey';
const CAPTCHA_PROVIDERS = { 1: 'hcaptcha', 2: 'recaptcha-enterprise', 3: 'recaptcha' };
const RETRY_CHANNEL_NAMES = { 11: 'SMS', 12: 'WHATSAPP', 4: 'CALL', 3: 'EMAIL' };
const VERIFY_LIMIT_CODE = 704;
const ONE_TAP_POLL_MS = 2000;
const TRUECALLER_POLL_INTERVAL_MS = 1000;
const TRUECALLER_POLL_DURATION_MS = 10000;
const TRUECALLER_MESSAGE_TYPE = 'MSG91_TC_VERIFY';

function apiFailure(response, fallbackMessage) {
    const error = new Error(response?.message || fallbackMessage);
    error.apiResponse = response;
    return error;
}

function isHttpFailure(error) {
    return Boolean(error) && typeof error === 'object' && !error.apiResponse && 'status' in error && 'data' in error;
}

function failurePayload(error) {
    if (error?.apiResponse) {
        return error.apiResponse;
    }
    return isHttpFailure(error) ? { ...error, error: error.data } : error;
}

function isEmail(identifier) {
    return String(identifier).includes('@');
}

function isTruecallerDeeplink(url) {
    return Boolean(url) && (/^truecallersdk:/i.test(url.trim()) || /^truecaller:/i.test(url.trim()));
}

function pick(source, keys) {
    const result = {};
    keys.forEach((key) => {
        if (source[key] != null && source[key] !== '') {
            result[key] = source[key];
        }
    });
    return result;
}

// ---- Settings: a view of the getWidgetProcess response, recomputed on every load ----

export function deriveSettings(widgetData, { hideMethod = null, inIframe = false } = {}) {
    const processType = String(widgetData?.processType?.value || '1');
    let showMobile = processType === '1' || processType === '2';
    let showEmail = processType === '1' || processType === '3';
    if (processType === '1' && hideMethod === 'mobile') {
        showMobile = false;
    } else if (processType === '1' && hideMethod === 'email') {
        showEmail = false;
    }
    const captchaType = widgetData?.captchaValidations && widgetData?.widgetMeta
        ? widgetData.widgetMeta.captcha_type || null
        : null;
    return {
        showMobile,
        showEmail,
        defaultMethod: showMobile ? 'mobile' : 'email',
        otpLength: Number(widgetData?.otpLength || 4),
        isMagicLink: widgetData?.verificationType === '2',
        retryTime: Number(widgetData?.retryTime || 25),
        retryCount: widgetData?.retryCount ?? 2,
        widgetType: String(widgetData?.widgetType?.value || '2'),
        captchaType,
        captchaProvider: captchaType ? CAPTCHA_PROVIDERS[captchaType] || 'unsupported' : 'none',
        truecallerEnabled: Number(widgetData?.truecaller) === 1,
        oneTapVerification: Boolean(widgetData?.oneTapVerification),
        // iFrame off + running inside an iframe: production hides its UI but still runs captcha and sends.
        uiAllowed: !(!widgetData?.iFrame && inIframe),
        defaultCountry: widgetData?.defaultCountry?.iso2 || 'in',
    };
}

// Resend choices offered when the countdown ends. `method` is 'mobile' or 'email'.
export function resendOptions(widgetData, method) {
    const widgetType = String(widgetData?.widgetType?.value || '2');
    if (widgetType === '1') {
        return [{ channel: null, name: method === 'mobile' ? 'CALL' : 'RESEND' }];
    }
    const options = [];
    (widgetData?.processes || []).forEach((process) => {
        if (String(process.processVia?.value) !== '5') {
            return;
        }
        const rawName = String(process.channel?.name || '').toUpperCase();
        if ((method === 'email') !== (rawName === 'EMAIL')) {
            return;
        }
        const value = process.channel?.value;
        const name = RETRY_CHANNEL_NAMES[String(value)] || (rawName === 'VOICE' ? 'CALL' : rawName);
        if (name && value != null && value !== '' && !options.some((option) => option.channel === String(value))) {
            options.push({ channel: String(value), name });
        }
    });
    return options;
}

// ---- Core ----

export function createOtpWidgetCore(options) {
    if (!options?.tokenAuth) {
        throw new Error('Token is missing!');
    }
    if (!options?.widgetId) {
        throw new Error('Widget Id is missing!');
    }
    if (typeof options.onSuccess !== 'function') {
        throw new Error('success callback function missing !');
    }
    const environment = MSG91_ENVIRONMENTS[options.environment || 'production'];
    if (!environment) {
        throw new Error(`Unknown environment "${options.environment}". Use "production" or "test".`);
    }
    const env = {
        ...environment,
        fallbackApiUrl: FALLBACK_API_URL,
        ...pick(options, ['apiUrl', 'hcaptchaSiteKey', 'recaptchaSiteKey', 'fallbackApiUrl']),
    };
    const deps = {
        fetch: (...args) => globalThis.fetch(...args),
        window: globalThis.window,
        document: globalThis.document,
        navigator: globalThis.navigator,
        screen: globalThis.screen,
        setInterval: (...args) => globalThis.setInterval(...args),
        clearInterval: (...args) => globalThis.clearInterval(...args),
        setTimeout: (...args) => globalThis.setTimeout(...args),
        clearTimeout: (...args) => globalThis.clearTimeout(...args),
        ...options.deps,
    };

    let widgetData = null;
    let currentBaseUrl = env.apiUrl;
    let loadGeneration = 0;
    let retryTimer = null;
    let oneTapTimer = null;
    let otpRequested = false;
    let truecallerBypass = false;
    let captcha = createCaptcha();
    let truecaller = createTruecaller();

    let state = initialState();
    function initialState() {
        return {
            phase: 'idle', // idle | loading | load-error | truecaller | identifier | code | verified | closed
            busy: false,
            settings: null,
            error: null,
            warnings: [],
            identifier: '',
            requestId: null,
            captcha: { provider: 'none', mode: null, ready: false, awaitingUser: false },
            truecaller: { status: 'disabled' }, // disabled | not-applicable | in-progress | verified | fallback
            resend: { secondsLeft: 0, options: [], used: 0, hidden: false },
            verifyLocked: false,
        };
    }
    function setState(patch) {
        state = { ...state, ...patch };
        options.onChange?.(state);
    }
    function reportFailure(error) {
        options.onFailure?.(failurePayload(error));
    }

    // ---- HTTP: same headers, error shape and backup-host rule as OTPService.js ----

    async function handleResponse(response) {
        const data = await response.json();
        if (!response.ok) {
            throw { status: response.status, message: data.message || data.errors?.[0] || 'Request failed', data };
        }
        return data;
    }

    async function request(path, init) {
        const requestInit = {
            ...init,
            headers: { Accept: 'application/json', 'Content-Type': 'application/json', tokenAuth: options.tokenAuth },
            credentials: 'omit',
        };
        let response = null;
        try {
            response = await deps.fetch(`${currentBaseUrl}${path}`, requestInit);
        } catch {
            response = null; // network failure: try the backup host
        }
        if (response && (response.ok || response.status < 500)) {
            return handleResponse(response);
        }
        if (!env.fallbackApiUrl || currentBaseUrl === env.fallbackApiUrl) {
            throw new Error('Request failed');
        }
        currentBaseUrl = env.fallbackApiUrl; // stays on the backup host for the rest of this instance
        return handleResponse(await deps.fetch(`${currentBaseUrl}${path}`, requestInit));
    }

    const get = (path) => request(path, { method: 'GET' });
    const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) });

    // ---- Captcha: provider chosen from the current getWidgetProcess response ----

    function createCaptcha() {
        let type = null;
        let siteKey = '';
        let token = null;
        let renderId = null;
        let initialized = false;
        let detached = null;

        const container = () =>
            (typeof options.captchaContainer === 'function' ? options.captchaContainer() : options.captchaContainer) || null;
        // No container: hCaptcha runs invisibly on send, as production does in headless mode.
        const invisible = () => !container();
        const publish = (patch) => setState({ captcha: { ...state.captcha, ...patch } });
        // A fresh element per load: Google refuses to render twice into the same element.
        const mount = () => {
            const host = container();
            host.replaceChildren();
            return host.appendChild(deps.document.createElement('div'));
        };

        function loadScript(src) {
            return new Promise((resolve, reject) => {
                const script = deps.document.createElement('script');
                script.src = src;
                script.async = true;
                script.defer = true;
                script.onload = () => resolve();
                script.onerror = () => reject(new Error(`Failed to load captcha script: ${src}`));
                deps.document.head.appendChild(script);
            });
        }

        async function init(widgetMeta) {
            if (!widgetMeta || !widgetMeta.captcha_type) {
                return;
            }
            type = widgetMeta.captcha_type;
            const provider = CAPTCHA_PROVIDERS[type];
            if (!provider) {
                // Production loads nothing for an unknown type and sends without a token.
                initialized = true;
                setState({ warnings: [...state.warnings, `Unsupported captcha_type ${type}: no captcha loaded.`] });
                publish({ provider: 'unsupported', mode: null, ready: false });
                return;
            }
            // reCAPTCHA Enterprise takes its site key from the response; the others prefer the environment key.
            siteKey = type === 2
                ? widgetMeta.captcha_site_key || widgetMeta.siteKey || ''
                : (type === 1 ? env.hcaptchaSiteKey : env.recaptchaSiteKey) || widgetMeta.captcha_site_key || widgetMeta.siteKey;

            if (type === 3 && invisible()) {
                throw new Error('captchaContainer is required: this widget uses reCAPTCHA (captcha_type 3), which is a visible box.');
            }
            const win = deps.window;
            const onToken = (value) => {
                token = value;
                publish({ awaitingUser: false });
            };
            const onExpired = () => {
                token = null;
            };
            if (type === 1) {
                if (!win.hcaptcha) {
                    await loadScript(HCAPTCHA_SCRIPT);
                }
                let target;
                if (invisible()) {
                    target = deps.document.createElement('div');
                    deps.document.body.appendChild(target);
                    detached = target;
                } else {
                    target = mount();
                }
                renderId = win.hcaptcha.render(target, {
                    sitekey: siteKey,
                    size: invisible() ? 'invisible' : 'normal',
                    callback: onToken,
                    'expired-callback': onExpired,
                    'error-callback': onExpired,
                });
            } else if (type === 2) {
                if (!win.grecaptcha?.enterprise) {
                    await loadScript(RECAPTCHA_ENTERPRISE_SCRIPT.replace(':siteKey', siteKey));
                }
            } else {
                if (!(win.grecaptcha?.render && win.grecaptcha?.ready)) {
                    await loadScript(RECAPTCHA_SCRIPT);
                }
                const target = mount();
                win.grecaptcha.ready(() => {
                    renderId = win.grecaptcha.render(target, { sitekey: siteKey, callback: onToken, 'expired-callback': onExpired });
                });
            }
            initialized = true;
            publish({ provider, mode: type === 2 || (type === 1 && invisible()) ? 'invisible' : 'visible', ready: true });
        }

        // Returns a token string, null (captcha not enabled) or { pending } / { siteKeyError }.
        async function getToken() {
            if (!initialized || !CAPTCHA_PROVIDERS[type]) {
                return null;
            }
            const win = deps.window;
            if (type === 2) {
                return new Promise((resolve) => {
                    const enterprise = win.grecaptcha?.enterprise;
                    if (!enterprise) {
                        resolve({ pending: true });
                        return;
                    }
                    try {
                        enterprise.ready(() => {
                            try {
                                enterprise.execute(siteKey, { action: 'sendOtp' })
                                    .then((value) => resolve(value || { pending: true }))
                                    .catch(() => resolve({ pending: true }));
                            } catch {
                                resolve({ siteKeyError: true });
                            }
                        });
                    } catch {
                        resolve({ siteKeyError: true });
                    }
                });
            }
            if (type === 1 && invisible()) {
                if (!win.hcaptcha || renderId === null) {
                    return { pending: true };
                }
                try {
                    const result = await win.hcaptcha.execute(renderId, { async: true });
                    return (typeof result === 'string' ? result : result?.response) || { pending: true };
                } catch {
                    return { pending: true };
                }
            }
            return token || { pending: true }; // visible box not solved yet
        }

        function reset() {
            token = null;
            const win = deps.window;
            try {
                if (type === 1 && win?.hcaptcha && renderId !== null) {
                    win.hcaptcha.reset(renderId);
                } else if (type === 3 && win?.grecaptcha?.reset && renderId !== null) {
                    win.grecaptcha.reset(renderId);
                }
            } catch {
                /* the provider may already be gone */
            }
        }

        function destroy() {
            reset();
            detached?.remove?.();
            container()?.replaceChildren?.();
            initialized = false;
        }

        return { init, getToken, reset, destroy };
    }

    // ---- Truecaller: session -> deeplink -> status polling, as truecaller/*.js ----

    function createTruecaller() {
        let attempted = false;
        let completed = false;
        let inProgress = false;
        let pollTimer = null;
        let pollTimeout = null;
        let visibilityHandler = null;
        let generation = 0;

        const win = () => deps.window;
        const nav = () => deps.navigator;

        function inIframe() {
            try {
                return win().self !== win().top || win() !== win().parent;
            } catch {
                return true;
            }
        }
        function minScreenEdge() {
            return deps.screen ? Math.min(deps.screen.width, deps.screen.height) : 0;
        }
        function likelyMobileDespiteDesktopUa() {
            if (nav().userAgentData?.mobile === true) {
                return true;
            }
            const touchPoints = nav().maxTouchPoints ?? 0;
            if (!(touchPoints > 0 || 'ontouchstart' in win())) {
                return false;
            }
            if (win().matchMedia?.('(pointer: coarse)').matches) {
                return true;
            }
            const edge = minScreenEdge();
            return (edge > 0 && edge <= 1024) || touchPoints >= 2;
        }
        function isIos() {
            return /iPhone|iPad|iPod/i.test(nav().userAgent || '')
                || nav().userAgentData?.platform === 'iOS'
                || (nav().platform === 'MacIntel' && (nav().maxTouchPoints ?? 0) > 1);
        }
        function isAndroid() {
            return /Android/i.test(nav().userAgent || '') || nav().userAgentData?.platform === 'Android';
        }
        // Enabled in the dashboard AND a device where the Truecaller app can open.
        function shouldRun() {
            if (Number(widgetData?.truecaller) !== 1 || !nav() || !win() || isIos()) {
                return false;
            }
            if (isAndroid()) {
                return true;
            }
            const mobileUa = /Android|iPhone|iPad|iPod|Mobi/i.test(nav().userAgent || '');
            const edge = minScreenEdge();
            return !mobileUa && likelyMobileDespiteDesktopUa() && edge > 0 && edge <= 1024;
        }
        function normalize(response) {
            const payload = response && typeof response.data === 'object' ? response.data : response;
            const status = payload?.status;
            const hasError = payload?.hasError === true;
            let type = payload?.type;
            if (!type) {
                if (status === 'success' || status === 'verified') {
                    type = 'success';
                } else if (status === 'error' || status === 'fail' || status === 'failed' || hasError) {
                    type = 'error';
                }
            }
            return { ...payload, type: hasError ? 'error' : type };
        }
        function isPending(response) {
            const status = (normalize(response)?.status ?? '').toLowerCase();
            return status === 'pending' || status === 'processing';
        }
        function isFailed(response) {
            if (!response || typeof response !== 'object' || isPending(response)) {
                return false;
            }
            if (response.hasError === true || response.status === 'fail' || response.status === 'failed') {
                return true;
            }
            const r = normalize(response);
            return r?.type === 'error' || ['failed', 'user_rejected', 'rejected', 'error', 'fail'].includes((r?.status ?? '').toLowerCase());
        }
        function successJwt(response) {
            const r = normalize(response);
            if (typeof r?.message !== 'string' || !r.message.length || ['pending', 'processing'].includes(r.status ?? '')) {
                return null;
            }
            return r.status === 'verified' || r.status === 'success' || r.type === 'success' ? r.message : null;
        }
        function mobileIdentifier(identifier) {
            if (!identifier?.length) {
                return undefined;
            }
            const digits = String(identifier).replace(/^\+/, '').replace(/\D/g, '') || String(identifier).replace(/^\+/, '');
            return digits && !Number.isNaN(+digits) ? digits : undefined;
        }

        function openDeeplink(deeplink) {
            if (inIframe()) {
                try {
                    win().parent.postMessage({ type: TRUECALLER_MESSAGE_TYPE, deeplink, source: 'msg91-otp-widget' }, '*');
                } catch {
                    /* the parent may still allow top navigation */
                }
                try {
                    win().top.location.href = deeplink;
                    return;
                } catch {
                    /* fall through to this frame */
                }
            }
            win().location.assign(deeplink);
        }

        function stop() {
            generation += 1;
            deps.clearInterval(pollTimer);
            deps.clearTimeout(pollTimeout);
            pollTimer = null;
            pollTimeout = null;
            if (visibilityHandler) {
                deps.document?.removeEventListener('visibilitychange', visibilityHandler);
                visibilityHandler = null;
            }
            inProgress = false;
        }
        // Truecaller is over for this load: the user verifies with OTP instead.
        function fallback(status = 'fallback') {
            stop();
            truecallerBypass = true;
            setState({ truecaller: { status }, phase: state.phase === 'truecaller' ? 'identifier' : state.phase });
        }
        function complete(jwt) {
            completed = true;
            stop();
            setState({ truecaller: { status: 'verified' } });
            finishSuccess({ token: jwt, message: jwt, mobile: mobileIdentifier(options.identifier) || '' });
        }
        function handleStatus(response) {
            if (completed || !response) {
                return;
            }
            if (isFailed(response)) {
                fallback();
                return;
            }
            const jwt = successJwt(response);
            if (jwt) {
                complete(jwt);
            }
        }
        async function fetchStatus(requestId) {
            try {
                return await get(`/widget/truecallerStatus/${requestId}`);
            } catch {
                return null; // production ignores a failed poll and keeps polling until the timeout
            }
        }

        function startPolling(requestId) {
            const mine = generation;
            visibilityHandler = async () => {
                if (deps.document.visibilityState !== 'visible' || completed) {
                    return;
                }
                const response = await fetchStatus(requestId);
                if (mine === generation) {
                    handleStatus(response);
                }
            };
            deps.document?.addEventListener('visibilitychange', visibilityHandler);

            // Timeout: one last status check, then manual OTP.
            pollTimeout = deps.setTimeout(async () => {
                if (completed || !inProgress || mine !== generation) {
                    return;
                }
                const response = await fetchStatus(requestId);
                if (mine !== generation || completed || !inProgress) {
                    return;
                }
                const jwt = response ? successJwt(response) : null;
                if (jwt) {
                    complete(jwt);
                } else {
                    fallback();
                }
            }, TRUECALLER_POLL_DURATION_MS);

            let latestTick = 0;
            const poll = async () => {
                if (completed) {
                    return;
                }
                const tick = ++latestTick;
                const response = await fetchStatus(requestId);
                if (mine === generation && tick === latestTick) {
                    handleStatus(response);
                }
            };
            poll();
            pollTimer = deps.setInterval(poll, TRUECALLER_POLL_INTERVAL_MS);
        }

        async function attempt() {
            inProgress = true;
            setState({ phase: 'truecaller', truecaller: { status: 'in-progress' } });
            const mine = generation;
            const query = new URLSearchParams({ widgetId: options.widgetId, isMobileSdk: '1' });
            const identifier = mobileIdentifier(options.identifier);
            if (identifier) {
                query.set('identifier', identifier);
            }
            let session;
            try {
                session = await get(`/widget/getTruecallerSession?${query.toString()}`);
            } catch {
                if (mine === generation) {
                    fallback();
                }
                return;
            }
            if (mine !== generation) {
                return;
            }
            const normalized = normalize(session);
            const deeplink = [normalized.deeplink, normalized.redirection_url].find(isTruecallerDeeplink);
            let requestId = normalized.message?.length ? normalized.message : '';
            if (!requestId && isTruecallerDeeplink(normalized.redirection_url)) {
                try {
                    requestId = new URL(normalized.redirection_url).searchParams.get('requestNonce') || '';
                } catch {
                    requestId = '';
                }
            }
            if (normalized.type !== 'success' || !deeplink || !requestId) {
                fallback();
                return;
            }
            openDeeplink(deeplink);
            startPolling(requestId);
        }

        // Runs once per load, before captcha, so Android still treats the deeplink as user-initiated.
        function tryInitial() {
            if (attempted || Number(widgetData?.truecaller) !== 1) {
                return;
            }
            attempted = true;
            if (!shouldRun()) {
                fallback('not-applicable');
                return;
            }
            attempt();
        }

        return { tryInitial, shouldRun, destroy: stop, inIframe };
    }

    // ---- Flow ----

    function teardown() {
        deps.clearInterval(retryTimer);
        deps.clearInterval(oneTapTimer);
        retryTimer = null;
        oneTapTimer = null;
        truecaller.destroy();
        captcha.destroy();
    }

    // Fetches the current settings and applies them. Call it every time the widget is opened or mounted.
    async function load() {
        const mine = ++loadGeneration;
        teardown();
        widgetData = null;
        currentBaseUrl = env.apiUrl;
        otpRequested = false;
        truecallerBypass = false;
        captcha = createCaptcha();
        truecaller = createTruecaller();
        state = initialState();
        setState({ phase: 'loading', busy: true });
        try {
            const response = await get(`/widget/getWidgetProcess?widgetId=${options.widgetId}`);
            if (mine !== loadGeneration) {
                return state;
            }
            if (!response || response.type === 'error') {
                throw apiFailure(response, 'Invalid response from widget configuration API');
            }
            widgetData = response.data || response;
            const settings = deriveSettings(widgetData, { hideMethod: options.hideMethod, inIframe: truecaller.inIframe() });
            setState({ settings, phase: 'identifier' });
            truecaller.tryInitial();
            // Once Truecaller has started, a later fallback never auto-sends an OTP.
            const truecallerBlocksAutoSend = !truecallerBypass && truecaller.shouldRun();

            if (widgetData.captchaValidations && widgetData.widgetMeta) {
                await captcha.init(widgetData.widgetMeta);
                if (mine !== loadGeneration) {
                    return state;
                }
            }
            setState({ busy: false });
            if (!truecallerBlocksAutoSend) {
                autoSendIdentifier();
            }
        } catch (error) {
            if (mine !== loadGeneration) {
                return state;
            }
            truecaller.destroy();
            setState({ phase: 'load-error', busy: false, error: 'Failed to load widget. Please try again.' });
            reportFailure(error);
        }
        return state;
    }

    function autoSendIdentifier() {
        const identifier = options.identifier;
        if (!identifier) {
            return;
        }
        const processType = String(widgetData?.processType?.value || '1');
        const normalized = String(identifier).replace(/^\+/, '');
        const email = isEmail(identifier);
        const numeric = normalized.length > 0 && !Number.isNaN(+normalized);
        if ((processType === '1' && (email || numeric)) || (processType === '2' && numeric) || (processType === '3' && email)) {
            send(identifier);
        }
    }

    function requestVariables() {
        if (String(widgetData?.widgetType?.value) === '1') {
            return null;
        }
        const variables = options.requestVariables;
        return variables && Object.keys(variables).length ? variables : null;
    }

    function finishSuccess(payload) {
        teardown();
        setState({ phase: 'verified', busy: false, error: null });
        options.onSuccess(payload);
    }

    function startRetryTimer() {
        deps.clearInterval(retryTimer);
        if (state.resend.hidden) {
            return;
        }
        let secondsLeft = Number(widgetData?.retryTime || 25);
        setState({ resend: { ...state.resend, secondsLeft, options: [] } });
        retryTimer = deps.setInterval(() => {
            secondsLeft -= 1;
            if (secondsLeft > 0) {
                setState({ resend: { ...state.resend, secondsLeft } });
                return;
            }
            deps.clearInterval(retryTimer);
            const max = widgetData?.retryCount ?? 2;
            const method = isEmail(state.identifier) ? 'email' : 'mobile';
            setState({
                resend: { ...state.resend, secondsLeft: 0, options: state.resend.used >= max ? [] : resendOptions(widgetData, method) },
            });
        }, 1000);
    }

    function hideResend() {
        deps.clearInterval(retryTimer);
        setState({ resend: { ...state.resend, hidden: true, secondsLeft: 0, options: [] } });
    }

    function lockVerification() {
        hideResend();
        setState({ verifyLocked: true });
    }

    const isVerifyLimit = (response) => Number(response?.code ?? response?.data?.code) === VERIFY_LIMIT_CODE;
    function shouldHideResend(response) {
        if (!response || typeof response !== 'object') {
            return false;
        }
        const message = String(response.message ?? response.data?.message ?? '');
        return isVerifyLimit(response) || /already verified/i.test(message);
    }

    async function send(identifier) {
        if (!widgetData) {
            throw new Error('Call load() and wait for it before send().');
        }
        if (state.busy) {
            return { sent: false, reason: 'busy' };
        }
        setState({ busy: true, error: null });
        try {
            if (!identifier) {
                throw new Error('Identifier is required');
            }
            const captchaResult = await captcha.getToken();
            if (captchaResult && typeof captchaResult === 'object') {
                // No token: production does not send. A visible box waits for the user.
                setState({
                    busy: false,
                    error: captchaResult.siteKeyError ? 'Something went wrong! Please contact website support.' : null,
                    captcha: { ...state.captcha, awaitingUser: !captchaResult.siteKeyError },
                });
                return { sent: false, reason: captchaResult.siteKeyError ? 'captcha-site-key-error' : 'captcha-pending' };
            }
            const body = {
                tokenAuth: options.tokenAuth,
                widgetId: options.widgetId,
                identifier: isEmail(identifier) ? String(identifier) : String(identifier).replace(/^\+/, ''),
            };
            const variables = requestVariables();
            if (variables) {
                body.requestVariables = variables;
            }
            if (captchaResult) {
                body.token = captchaResult;
            }
            const response = await post('/widget/sendOtp', body);
            if (!response || response.type !== 'success') {
                throw apiFailure(response, 'Failed to send OTP');
            }
            const data = response.data || response;
            const requestId = response.message || data.request_id || data.requestId || data.reqId;
            otpRequested = true;
            if (response.invisibleVerified && response['access-token']) {
                finishSuccess({ ...response, referenceId: response.message, message: response['access-token'] });
                return { sent: true, verified: true };
            }
            setState({
                phase: 'code',
                busy: false,
                identifier: String(identifier),
                requestId,
                verifyLocked: false,
                resend: { secondsLeft: 0, options: [], used: 0, hidden: false },
            });
            startRetryTimer();
            if (widgetData.oneTapVerification) {
                checkOneTap(true);
            }
            return { sent: true, requestId };
        } catch (error) {
            captcha.reset();
            setState({ busy: false, error: error.message || error.data?.message || 'Failed to send OTP' });
            reportFailure(error);
            return { sent: false, reason: 'error' };
        }
    }

    async function verify(otp) {
        if (state.busy || state.verifyLocked) {
            return { verified: false, reason: state.verifyLocked ? 'locked' : 'busy' };
        }
        setState({ busy: true, error: null });
        try {
            if (!otp) {
                throw new Error('OTP is required');
            }
            if (!state.requestId) {
                throw new Error('Request ID is required. Please send OTP first.');
            }
            const response = await post('/widget/verifyOtp', {
                tokenAuth: options.tokenAuth,
                widgetId: options.widgetId,
                otp,
                reqId: state.requestId,
            });
            if (!response || !(response.type === 'success' || response.message === 'OTP verified successfully')) {
                throw apiFailure(response, 'Invalid OTP');
            }
            finishSuccess(response);
            return { verified: true };
        } catch (error) {
            setState({ busy: false, error: error.message || error.data?.message || 'Invalid OTP' });
            if (isVerifyLimit(error?.apiResponse || error?.data)) {
                lockVerification();
            }
            reportFailure(error);
            return { verified: false, reason: 'error' };
        }
    }

    // `channel` is one of state.resend.options[].channel (null for the single default resend).
    async function retry(channel = null) {
        if (state.busy) {
            return { resent: false, reason: 'busy' };
        }
        setState({ busy: true, error: null });
        try {
            const max = widgetData?.retryCount ?? 2;
            if (state.resend.used >= max) {
                throw new Error('Retry limit reached');
            }
            if (!state.requestId) {
                throw new Error('Request ID is required. Please send OTP first.');
            }
            setState({ resend: { ...state.resend, used: state.resend.used + 1, options: [] } });
            const body = {
                tokenAuth: options.tokenAuth,
                widgetId: options.widgetId,
                reqId: state.requestId,
                retryChannel: channel == null || channel === '' ? null : String(channel).trim(),
            };
            const variables = requestVariables();
            if (variables) {
                body.requestVariables = variables;
            }
            const response = await post('/widget/retryOtp', body);
            if (shouldHideResend(response)) {
                if (isVerifyLimit(response)) {
                    lockVerification();
                } else {
                    hideResend();
                }
                if (response?.type === 'success') {
                    setState({ busy: false });
                    return { resent: true };
                }
                throw apiFailure(response, 'Failed to retry OTP');
            }
            if (!response || response.type !== 'success') {
                throw apiFailure(response, 'Failed to retry OTP');
            }
            setState({ busy: false });
            if (state.resend.used >= max) {
                hideResend();
            } else {
                startRetryTimer();
            }
            return { resent: true };
        } catch (error) {
            if (shouldHideResend(error?.apiResponse || error?.data || error)) {
                if (isVerifyLimit(error?.apiResponse || error?.data)) {
                    lockVerification();
                } else {
                    hideResend();
                }
            }
            setState({ busy: false, error: error.message || error.data?.message || 'Failed to retry OTP' });
            reportFailure(error);
            return { resent: false, reason: 'error' };
        }
    }

    // WhatsApp one-tap: poll until the request is verified, expired or fails.
    async function checkOneTap(startPolling) {
        let response;
        try {
            response = await post('/widget/isOneTapAuthenticated', { requestId: state.requestId, tokenAuth: options.tokenAuth });
        } catch (error) {
            deps.clearInterval(oneTapTimer);
            options.onFailure?.(error);
            return;
        }
        if (state.phase !== 'code') {
            return;
        }
        if (response?.type !== 'success') {
            deps.clearInterval(oneTapTimer);
            options.onFailure?.(response);
            return;
        }
        if (response.message === 'Verification Pending' && !response.verified) {
            if (startPolling) {
                deps.clearInterval(oneTapTimer);
                oneTapTimer = deps.setInterval(() => checkOneTap(false), ONE_TAP_POLL_MS);
            }
            return;
        }
        deps.clearInterval(oneTapTimer);
        if (response.verified) {
            if (typeof response.message === 'string' && (response.message.startsWith('eyJ') || response.message === 'Already Verified')) {
                finishSuccess(response.message);
            }
        } else if (response.message === 'Verification Expired') {
            options.onFailure?.(response.message);
            teardown();
            setState({ phase: 'closed' });
        }
    }

    function close() {
        const magicLinkSent = widgetData?.verificationType === '2' && otpRequested;
        teardown();
        setState({ phase: 'closed', busy: false });
        options.onFailure?.({
            code: 0,
            closeByUser: true,
            magicLinkSent,
            message: magicLinkSent ? 'Magic Link Sent.' : 'User cancelled the verification process.',
        });
    }

    function destroy() {
        loadGeneration += 1;
        teardown();
    }

    return { load, send, verify, retry, close, destroy, getState: () => state, getWidgetData: () => widgetData };
}

// For a page that embeds the widget in an iframe: the top page must open the Truecaller deeplink
// the iframe posts. Call this once on the top page (the production script does it automatically).
export function installTruecallerParentListener(win = globalThis.window) {
    if (!win || win.__msg91TruecallerBridgeInstalled) {
        return;
    }
    try {
        if (win.self !== win.top) {
            return;
        }
    } catch {
        return;
    }
    win.__msg91TruecallerBridgeInstalled = true;
    win.addEventListener('message', (event) => {
        const data = event.data;
        if (!data || data.type !== TRUECALLER_MESSAGE_TYPE) {
            return;
        }
        const deeplink = typeof data.deeplink === 'string' ? data.deeplink : data.payload?.deeplink;
        if (isTruecallerDeeplink(deeplink)) {
            win.location.assign(deeplink);
        }
    });
}
