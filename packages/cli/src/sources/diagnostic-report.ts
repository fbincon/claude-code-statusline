import type { SourceContext, SourceInspection } from '@fbincon/statusline-core/contracts/ui';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { applicableJob, latestSourceJob } from '@fbincon/statusline-core/editor/source-compatibility';
import { sourceObservationPending } from '@fbincon/statusline-core/editor/source-observation';
import { sourceValueOrigin } from '@fbincon/statusline-core/editor/source-summary';
import { t, type Language } from '@fbincon/statusline-core/i18n/messages';
import { ArgumentError } from '../config/arguments.js';

const reportIdentity = { schema_version: 1, command: 'source diagnose', redacted: true } as const;
// Historical records can contain arbitrary reason strings. Keep only known
// reason codes in the shareable report, as with the other diagnostic commands.
const shareableReasons = new Set([
    'account', 'ambiguous', 'association_unavailable', 'auth', 'authentication', 'binding', 'branch_mismatch',
    'cancelled', 'check_details_truncated', 'completed', 'conflict', 'context_changed', 'detached', 'disabled',
    'error', 'exit', 'filter_blocked', 'forbidden', 'identity', 'input', 'invalid', 'invalid_output', 'io_error',
    'lease_expired', 'lookup_failed', 'missing', 'missing_file', 'missing_program', 'network',
    'newer_than_input', 'no_checks', 'no_consumers', 'no_pr', 'no_session', 'not_refreshed', 'not_repo',
    'not_repository', 'off', 'output_limit', 'partial', 'permission', 'pointer', 'policy_unavailable',
    'rate_limit', 'read_error', 'refresh_failed', 'retry', 'running', 'scheduled', 'scope', 'time', 'timeout',
    'type', 'unbound', 'unknown_checks', 'unsupported', 'valid', 'version',
]);
const reason = (value: string) => shareableReasons.has(value) ? value : 'unknown';

export function redactedSourceReport(report: SourceInspection, context: SourceContext) {
    const { source, view, automatic } = report;
    const job = latestSourceJob(report.jobs, source, context);
    const automated = automatic.state !== 'off';
    // The scheduler can seed its timing from a manual refresh. Only a
    // matching job with an automatic trigger establishes an automatic attempt.
    const automaticAttempt = report.jobs.some(job => job.trigger === 'automatic' && applicableJob(job, source, context));
    return {
        ...reportIdentity,
        source: { kind: source.kind, authorized: source.enabled },
        automatic: {
            authorized: automated, runtime_required: automated, state: automatic.state, reason: reason(automatic.reason),
            attempt_recorded: automaticAttempt ? true : null, next_attempt_recorded: automatic.next_at !== null,
        },
        latest_refresh: job ? {
            trigger: job.trigger, state: job.state, reason: reason(job.reason), settled: !sourceObservationPending(job),
            result_recorded: Boolean(job.result),
        } : null,
        observation: {
            state: view.state, reason: reason(view.reason), value_available: view.value !== null,
            value_origin: sourceValueOrigin(view), freshness: view.freshness,
        },
    };
}

export function redactedSourceFailure(error: unknown, language: Language) {
    let code = 'diagnostic_unavailable';
    if (error instanceof ConfigError && error.key === 'sources.error.not_found') code = 'source_not_found';
    else if (error instanceof ArgumentError || error instanceof ConfigError &&
        ['sources.error.invalid', 'errors.formatting.must_be_an_integer_from_through'].includes(error.key))
        code = 'invalid_request';
    const next_action = code === 'invalid_request' ? 'check_arguments'
        : code === 'source_not_found' ? 'check_configuration' : 'check_storage';
    return { ...reportIdentity, error: { code, message: t('diagnostics.redacted_error', language),
        next_action, next_action_message: t('diagnostics.action.' + next_action, language) } };
}
