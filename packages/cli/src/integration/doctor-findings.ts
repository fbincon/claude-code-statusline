import type { DiagnosticAction, DiagnosticFinding, DiagnosticRole, DiagnosticState, DiagnosticTarget } from '@fbincon/statusline-core/diagnostics/report';
import { text } from '@fbincon/statusline-core/i18n/messages';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { localizedError } from '../errors.js';
import { AGENT_ROWS, RUNTIME, type Diagnostic, type ModSpec } from './model.js';

export interface DoctorDiagnostic extends Diagnostic {
    finding: Omit<DiagnosticFinding, 'message' | 'next_action_message'>;
}
const severity = { OK: 'info', WARN: 'warning', ERROR: 'error' } as const;

export function doctorRow(level: Diagnostic['level'], code: string, target: DiagnosticTarget, state: DiagnosticState,
    message: Diagnostic['message'], nextAction: DiagnosticAction | null = null, details?: Record<string, unknown>): DoctorDiagnostic {
    return { level, message, finding: { code, severity: severity[level], target,
        evidence: details ? { state, details } : { state }, next_action: nextAction } };
}

export function doctorTarget(kind: DiagnosticTarget['kind'], role: DiagnosticRole, path?: string): DiagnosticTarget {
    return { kind, role, ...(path === undefined ? {} : { path }) };
}

export function pluginRole(spec: ModSpec): 'native-mod' | 'runtime-mod' | 'agent-rows-mod' {
    return spec === RUNTIME ? 'runtime-mod' : spec === AGENT_ROWS ? 'agent-rows-mod' : 'native-mod';
}

/** Bind the target once when a series of related checks share the same input. */
export function onTarget(rows: DoctorDiagnostic[], target: DiagnosticTarget) {
    return (level: Diagnostic['level'], code: string, state: DiagnosticState, key: string,
        params: Record<string, unknown> = {}, next: DiagnosticAction | null = null, details?: Record<string, unknown>) => {
        rows.push(doctorRow(level, code, target, state, text(key, params), next, details));
    };
}

export function doctorFailure(target: DiagnosticTarget, code: string, next: DiagnosticAction, error: unknown): DoctorDiagnostic {
    let state: DiagnosticState = 'unreadable';
    if (error instanceof ConfigError) switch (error.code) {
        case 'preference_permissions': code = 'preference_permissions'; state = 'denied'; break;
        case 'preference_repair_required': code = 'preference_invalid'; state = 'invalid'; break;
        case 'unsupported_preference_schema': code = 'preference_schema_unsupported'; state = 'incompatible'; break;
        case 'configuration_conflict': state = 'conflict'; break;
        case 'invalid_configuration': state = 'invalid'; break;
    }
    return doctorRow('ERROR', code, target, state,
        error instanceof ConfigError ? localizedError(error) : String(error), next,
        error instanceof ConfigError ? { reason: error.code } : undefined);
}
