import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { makeDiagnosticReport, type DiagnosticAction, type DiagnosticCommand, type DiagnosticFinding,
    type DiagnosticProbe, type DiagnosticState, type DiagnosticTarget } from '@fbincon/statusline-core/diagnostics/report';
import { t, text, type Language } from '@fbincon/statusline-core/i18n/messages';
import { errorDescription } from '@fbincon/statusline-platform/errors';
import { ArgumentError } from '../config/arguments.js';
import { localizedError } from '../errors.js';

export const requestTarget: DiagnosticTarget = { kind: 'invocation', role: 'request' };

export function runDiagnosticProbe<T>(probes: DiagnosticProbe[], effect: DiagnosticProbe['effect'],
    target: DiagnosticTarget, check: () => T): T {
    let outcome: DiagnosticProbe['outcome'] = 'failed';
    try {
        const result = check();
        outcome = 'completed';
        return result;
    } finally {
        probes.push({ effect, target, outcome });
    }
}

export function diagnosticReport(command: DiagnosticCommand, language: Language, redacted: boolean,
    findings: DiagnosticFinding[], probes: DiagnosticProbe[]) {
    const report = makeDiagnosticReport(command, redacted, findings, probes);
    return { ...report, checks: report.checks.map(check => check.next_action === null ? check : {
        ...check, next_action_message: t('diagnostics.action.' + check.next_action, language),
    }) };
}

interface Failure {
    code: string;
    state: DiagnosticState;
    action: DiagnosticAction;
}
const inputFailures: Readonly<Record<string, Failure>> = {
    'diagnose.error.json': { code: 'input_invalid_json', state: 'invalid', action: 'check_input' },
    'diagnose.error.input': { code: 'input_not_object', state: 'invalid', action: 'check_input' },
    'diagnose.error.file': { code: 'input_file_missing', state: 'absent', action: 'check_input' },
    'diagnose.error.size': { code: 'input_too_large', state: 'invalid', action: 'check_input' },
    'diagnose.error.read': { code: 'input_unreadable', state: 'unreadable', action: 'check_input' },
    'diagnose.error.path': { code: 'input_path_invalid', state: 'invalid', action: 'check_input' },
    'diagnose.error.time': { code: 'invalid_observation_time', state: 'invalid', action: 'check_arguments' },
    'diagnose.error.required': { code: 'input_required', state: 'absent', action: 'check_arguments' },
};

interface DiagnosticFailureOptions {
    command: DiagnosticCommand;
    redacted?: boolean;
    target?: DiagnosticTarget;
    probes?: DiagnosticProbe[];
}

function failureResult(error: unknown, target: DiagnosticTarget): Failure {
    if (error instanceof ConfigError && Object.hasOwn(inputFailures, error.key))
        return inputFailures[error.key]!;
    if (error instanceof ArgumentError || error instanceof ConfigError && error.code === 'invalid_request')
        return { code: 'invalid_request', state: 'invalid', action: 'check_arguments' };
    if (target.kind === 'input') return { code: 'input_unreadable', state: 'unreadable', action: 'check_input' };
    if (target.kind === 'configuration') {
        if (error instanceof ConfigError && error.code === 'configuration_conflict')
            return { code: 'configuration_conflict', state: 'conflict', action: 'check_configuration' };
        return { code: 'configuration_unavailable', state: 'unreadable', action: 'check_configuration' };
    }
    if (target.role === 'package')
        return { code: 'installation_identity_unavailable', state: 'unverified', action: 'review_package' };
    return { code: 'diagnostic_unavailable', state: 'unreadable', action: 'check_storage' };
}

export function reportDiagnosticFailure(error: unknown, language: Language, output: (text: string) => void,
    errors: (text: string) => void, json: boolean, options: DiagnosticFailureOptions): number {
    const { command, target = requestTarget, redacted = false, probes = [] } = options;
    const failure = failureResult(error, target);
    const localized = redacted ? text('diagnostics.redacted_error') : error instanceof ConfigError ? localizedError(error)
        : error instanceof ArgumentError ? text(error.key, error.params)
        : command === 'diagnose' ? text('diagnose.error.read') : text('diagnostics.failure_detail', { detail: errorDescription(error) });
    const message = t(localized.key, language, localized.params);
    if (json || redacted) {
        const code = redacted ? failure.code : error instanceof ConfigError ? error.code
            : error instanceof ArgumentError ? 'invalid_request' : 'io_error';
        const check: DiagnosticFinding = { code: failure.code, severity: 'error', target: failure.action === 'check_arguments' ? requestTarget : target,
            evidence: { state: failure.state }, message, next_action: failure.action };
        output(JSON.stringify({ error: { code, message, localization: localized },
            diagnostics: diagnosticReport(command, language, redacted, [check], probes) },
        (_key, value: unknown) => typeof value === 'bigint' ? String(value) : value) + '\n');
    } else errors(t('cli.error', language, { detail: message }) + '\n');
    return 2;
}
