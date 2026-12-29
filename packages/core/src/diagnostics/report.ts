import { BY_SCOPE } from '../config/catalog.js';
import type { FileRole } from '../config/file-rules.js';
import type { DiagnoseResult, EvidenceStatus, Scope } from '../contracts/ui.js';

export const DIAGNOSTIC_REPORT_VERSION = 1;
export type DiagnosticCommand = 'doctor' | 'diagnose';
export type DiagnosticSeverity = 'info' | 'warning' | 'error';
export type DiagnosticRole = FileRole | 'request' | 'configuration-root' | 'runtime-root' | 'cache-root' | 'product-storage' |
    'node' | 'launcher' | 'package' | 'terminal' | 'git-worktree' | 'claude-host' | 'hook' | 'stdin' | 'input-file' |
    'observations' | 'component';
export interface DiagnosticTarget {
    kind: 'invocation' | 'storage' | 'configuration' | 'installation' | 'terminal' | 'input' | 'component';
    role: DiagnosticRole;
    scope?: Scope;
    type_id?: string;
    path?: string;
    id?: string;
}
export type DiagnosticState = EvidenceStatus | 'valid' | 'invalid' | 'absent' | 'unreadable' | 'incompatible' | 'conflict' |
    'unverified' | 'selected' | 'verified' | 'pending' | 'enabled' | 'disabled' | 'suspended' | 'denied' | 'matched' |
    'different' | 'unwritable' | 'unsafe_target';
export type DiagnosticAction = 'check_arguments' | 'check_input' | 'capture_input' | 'check_storage' | 'review_recovery' |
    'review_installation' | 'review_preference' | 'use_supported_version' | 'check_configuration' | 'check_terminal' |
    'check_git_policy' | 'restart_host' | 'review_package' | 'check_observations';
export interface DiagnosticFinding {
    /** Stable result code from the check, independent of translated text. */
    code: string;
    severity: DiagnosticSeverity;
    target: DiagnosticTarget;
    evidence: { state: DiagnosticState; details?: Record<string, unknown> };
    next_action: DiagnosticAction | null;
    message?: string;
    next_action_message?: string;
}
export interface DiagnosticProbe {
    target: DiagnosticTarget;
    effect: 'read_local' | 'local_process' | 'temporary_file' | 'temporary_terminal_mode';
    outcome: 'completed' | 'failed' | 'skipped';
}
export interface DiagnosticReport {
    schema_version: typeof DIAGNOSTIC_REPORT_VERSION;
    command: DiagnosticCommand;
    redacted: boolean;
    checks: DiagnosticFinding[];
    probes: DiagnosticProbe[];
}

function shareableTarget({ kind, role, scope, type_id }: DiagnosticTarget): DiagnosticTarget {
    return { kind, role, ...(scope ? { scope } : {}),
        ...(scope && type_id && BY_SCOPE[scope].has(type_id) ? { type_id } : {}) };
}

/** Build shared reports from known codes and states. Free-form evidence and
 * local messages can contain arbitrary input, including paths inside text. */
export function makeDiagnosticReport(command: DiagnosticCommand, redacted: boolean, checks: DiagnosticFinding[],
    probes: DiagnosticProbe[]): DiagnosticReport {
    const report: DiagnosticReport = { schema_version: DIAGNOSTIC_REPORT_VERSION, command, redacted, checks, probes };
    if (!redacted) return report;
    const projected = checks.map(({ code, severity, target, evidence, next_action }) => ({
        code, severity, target: shareableTarget(target), evidence: { state: evidence.state }, next_action,
    }));
    // Per-agent and per-instance data is intentionally not present in a
    // shared report. Keep each remaining distinct finding once.
    return { ...report, checks: [...new Map(projected.map(finding => [JSON.stringify(finding), finding])).values()],
        probes: [...new Map(probes.map(({ effect, outcome, target }) => {
            const probe = { effect, outcome, target: shareableTarget(target) };
            return [JSON.stringify(probe), probe];
        })).values()],
    };
}

const inputActions: Readonly<Partial<Record<EvidenceStatus, DiagnosticAction>>> = {
    invalid_field: 'check_input',
    not_observed: 'capture_input',
    association_unavailable: 'capture_input',
    session_mismatch: 'capture_input',
    prompt_mismatch: 'capture_input',
    stale: 'capture_input',
    newer_than_input: 'capture_input',
    source_unavailable: 'check_observations',
    partial: 'check_observations',
    collector_off: 'check_configuration',
    unsupported_host: 'use_supported_version',
};

/** Project the real input observation states without guessing availability
 * from the visible rows. An observed zero need not produce a visible row. */
export function inputFindings(result: DiagnoseResult, target: DiagnosticTarget, configDir: string): DiagnosticFinding[] {
    const { scope, configuration } = result;
    const checks: DiagnosticFinding[] = [
        { code: 'input_accepted', severity: 'info', target: { ...target, scope },
            evidence: { state: 'valid', details: { observed_at: result.observed_at, include_local: result.include_local } }, next_action: null },
    ];
    if (configuration) {
        const reason = configuration.reason;
        const fallback = reason !== 'profile' && reason !== 'user_default' && reason !== 'unbound';
        checks.push({
            code: fallback ? 'configuration_target_unverified' : 'configuration_target_selected',
            severity: fallback ? 'warning' : 'info',
            target: { kind: 'configuration', role: 'configuration-root', scope, path: configDir },
            evidence: { state: fallback ? 'unverified' : 'selected', details: { reason, profile_id: configuration.profile_id,
                profile_name: configuration.profile_name, project_root: configuration.project_root } },
            next_action: fallback ? 'check_configuration' : null,
        });
    }
    for (const instance of result.instances) {
        if (!instance.enabled) continue;
        const item: DiagnosticTarget = { kind: 'component', role: 'component', scope, type_id: instance.type_id, id: instance.id };
        for (const { status, source, scope: sourceScope, observed_at, freshness, fields } of instance.evidence) {
            const action = inputActions[status] ?? null;
            checks.push({ code: 'observation_' + status, severity: action ? 'warning' : 'info', target: item,
                evidence: { state: status, details: { source, scope: sourceScope, observed_at, freshness, fields } },
                next_action: action });
        }
        if (instance.reasons.some(reason => reason.code === 'diagnostic_input_missing_session'))
            checks.push({ code: 'observation_session_missing', severity: 'warning', target: item,
                evidence: { state: 'not_observed' }, next_action: 'capture_input' });
    }
    return checks;
}
