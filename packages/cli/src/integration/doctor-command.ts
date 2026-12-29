import { renderMessage, type Language } from '@fbincon/statusline-core/i18n/messages';
import type { DiagnosticProbe } from '@fbincon/statusline-core/diagnostics/report';
import { diagnosticReport } from '../diagnostics/report.js';
import { describeDirectInstallation, type DirectInstallationReview } from '../management/direct-installation.js';
import { inspectDoctor } from './doctor.js';
import { doctorRow, doctorTarget } from './doctor-findings.js';
import type { InstallContext } from './model.js';

export function doctorCommand(context: InstallContext, identity: DirectInstallationReview | null, language: Language,
    stdout: (value: string) => void, flags: { json?: boolean; redact?: boolean }, precedingProbes: DiagnosticProbe[]): number {
    const json = flags.json === true || flags.redact === true;
    const { rows, probes } = inspectDoctor(context, undefined, !json);
    const identityConflict = identity?.requiresReview || identity?.evidence.state === 'conflict';
    if (identity) {
        const known = identity.evidence.state === 'verified';
        const level = identityConflict ? 'ERROR' : known ? 'OK' : 'WARN';
        const state = identityConflict ? 'conflict' : known ? 'verified' : 'unverified';
        const lines = flags.redact ? [] : describeDirectInstallation(identity, language);
        if (!json) for (const line of lines) stdout('[' + level + '] ' + line + '\n');
        rows.unshift(doctorRow(level, 'installation_identity_' + state, doctorTarget('installation', 'package', identity.identity.prefix),
            state, lines.join('\n'), level === 'OK' ? null : 'review_package', {
                version: identity.identity.version, inventory_sha256: identity.identity.inventory_sha256,
                registration: identity.registration, locations: identity.evidence.locations,
                node: identity.evidence.node, entry: identity.identity.entry,
                shared_bindings_verified: identity.evidence.shared_bindings_verified,
            }));
    }
    if (json) {
        const checks = rows.map(({ finding, message }) => flags.redact ? finding : { ...finding, message: renderMessage(message, language) });
        const diagnostics = diagnosticReport('doctor', language, flags.redact === true, checks, [...precedingProbes, ...probes]);
        stdout(JSON.stringify({ diagnostics }, null, 2) + '\n');
    } else {
        for (const row of identity ? rows.slice(1) : rows)
            stdout('[' + row.level + '] ' + renderMessage(row.message, language) + '\n');
    }
    return rows.some(row => row.level === 'ERROR') ? 1 : 0;
}
