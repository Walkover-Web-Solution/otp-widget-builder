// Turns the extracted contract into the generated reference files of the skill.

const banner = (contract) => `<!-- GENERATED FILE. Do not edit by hand.
     Source: ${contract.source.repository}@${contract.source.branch}, ${contract.source.files.length} files under core-js/src (contract hash ${contract.source.sourceHash}).
     Rendered from the contract the widget source publishes. Update: npm run skill:sync -->`;

const code = (value) => `\`${value}\``;
const list = (values) => (values.length ? values.map(code).join(', ') : 'none');

export function renderContractJson(contract) {
    return `${JSON.stringify(contract, null, 2)}\n`;
}

export function renderApiContract(contract) {
    const t = contract.transport;
    const lines = [
        banner(contract),
        '',
        '# MSG91 OTP widget API contract',
        '',
        'This is what the production widget (`core-js/src`, branch `production-js`) sends and reads. It is derived from the client code, not from a backend specification: a field listed here is one the client uses, and a field not listed here is one the client never touches. Do not use an endpoint, parameter, header or response field that is absent from this file.',
        '',
        `Contract hash: ${code(contract.source.sourceHash)} (\`source.sourceHash\` in \`contract.json\`). It changes only when something in this contract changes.`,
        '',
        '## Transport',
        '',
        '| Item | Value in the code |',
        '| --- | --- |',
        `| Base URL | Build env \`OTP_PROVIDER_API_URL\` joined with \`OTP_PROVIDER_MSG_MID_PROXY\` (default ${code(t.defaultPathPrefix)}). When the env is unset the code uses ${code(t.defaultApiUrlWhenEnvUnset)}. Deployed values: \`../environments.md\`. |`,
        `| Headers on every call | ${Object.entries(t.headers).map(([k, v]) => code(`${k}: ${v}`)).join(', ')} |`,
        `| \`fetch\` credentials | ${code(t.credentials)} |`,
        `| HTTP error (\`!response.ok\`) | The service throws ${code(`{ ${t.httpErrorThrown} }`)} |`,
        `| Backup host | ${code(t.fallbackApiUrl)}. Used when ${code(t.fallbackCondition)} (status 0 means \`fetch\` rejected). The same request is repeated once on the backup host${t.fallbackIsSticky ? ', and every later call of that widget instance goes to the backup host' : ''}. A 4xx never triggers it. The URL is hard-coded, so it applies to every build. |`,
        '',
        '## Endpoints',
        '',
    ];
    contract.endpoints.forEach((endpoint) => {
        lines.push(`### ${endpoint.method} ${endpoint.path}`, '');
        lines.push(`- Service method: ${code(`OTPService.${endpoint.serviceMethod}()`)}; called from ${list(endpoint.calledFrom)}.`);
        if (endpoint.query.length || endpoint.optionalQuery.length) {
            lines.push(`- Query: ${list(endpoint.query)}${endpoint.optionalQuery.length ? `; optional: ${list(endpoint.optionalQuery)}` : ''}.`);
        }
        lines.push(
            endpoint.method === 'GET'
                ? '- No request body.'
                : `- JSON body: ${list(endpoint.body)}${endpoint.optionalBody.length ? `; only when present: ${list(endpoint.optionalBody)}` : ''}.`
        );
        lines.push(`- Response fields the client reads: ${list(endpoint.responseFieldsRead)}.`, '');
    });
    const tc = contract.truecaller;
    lines.push(
        '## Values the client compares against',
        '',
        '| What | Value |',
        '| --- | --- |',
        `| Verify limit reached (verify locked, resend hidden) | response or error \`code\` ${code(contract.verifyLimitCode)} |`,
        `| \`message\` values with a meaning | ${list(contract.messageSentinels)} |`,
        `| Retry channel codes (\`retryChannel\`) | ${Object.entries(contract.retryChannelCodes).map(([k, v]) => `${code(k)} ${v}`).join(', ')} |`,
        `| Retry processes | \`processes[]\` items whose \`processVia.value\` is ${code(contract.retryProcessVia)} |`,
        `| One-tap poll interval | ${contract.oneTapPollIntervalMs} ms |`,
        `| Captcha types handled | ${list(contract.captcha.types)} |`,
        `| Captcha scripts | ${list([...contract.captcha.scriptUrls, t.recaptchaEnterpriseScriptUrl])} |`,
        `| reCAPTCHA Enterprise action | ${code(contract.captcha.enterpriseAction)} |`,
        `| Truecaller enabled when | ${code(tc.enabledWhen)} |`,
        `| Truecaller deeplink schemes | ${list(tc.deeplinkSchemes)} |`,
        `| Truecaller status values | ${list(tc.statusValues)} |`,
        `| Truecaller poll | every ${tc.TRUECALLER_POLL_INTERVAL_MS} ms for ${tc.TRUECALLER_POLL_DURATION_MS} ms (${tc.TRUECALLER_EMBED_POLL_DURATION_MS} ms on hosts outside ${list(tc.firstPartyHostSuffixes)}) |`,
        `| Truecaller iframe message type | ${code(tc.TRUECALLER_POST_MESSAGE_TYPE)} |`,
        '',
        '## `initSendOTP` (the published script)',
        '',
        `- Required options: ${list(contract.initOptions.required)}.`,
        `- Globals it defines: ${list(contract.initOptions.exposedGlobals)}.`,
        `- Every other option is forwarded as \`requestVariables\` unless it is one of: ${list(contract.initOptions.notForwardedAsRequestVariables)}.`,
        ''
    );
    return lines.join('\n');
}

export function renderWidgetProcessFields(contract) {
    const d = contract.defaults;
    return [
        banner(contract),
        '',
        '# `getWidgetProcess` fields the production widget reads',
        '',
        'Every path below is read somewhere in `core-js/src`. The widget takes the settings object from `response.data`, or from the response itself when there is no `data`. A field of the API response that is not in this table is not used by production: do not build behaviour on it. What each field does is described in `../dynamic-config.md`, which must cover exactly this list (checked by `npm run skill:check` in the skill repository).',
        '',
        '| Field path | Read in |',
        '| --- | --- |',
        ...contract.widgetProcessFields.map((field) => `| ${code(field.path)} | ${field.readIn.map(code).join(', ')} |`),
        '',
        '## Defaults the code applies when a field is missing',
        '',
        '| Field | Default |',
        '| --- | --- |',
        `| \`retryTime\` | ${d.retryTimeSeconds} seconds |`,
        `| \`retryCount\` | ${d.retryCount} |`,
        `| \`otpLength\` | ${d.otpLength} |`,
        `| \`processType.value\` | ${code(d.processType)} |`,
        '',
    ].join('\n');
}
