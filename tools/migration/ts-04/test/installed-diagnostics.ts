import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rolePath } from '@fbincon/statusline-cli/config/layout';
import type { DiagnoseResult } from '@fbincon/statusline-core/contracts/ui';
import type { DiagnosticReport } from '@fbincon/statusline-core/diagnostics/report';
import type { PresentationEvidence } from '@fbincon/statusline-core/editor/preview-evidence';
import { snapshot } from '../../../acceptance/editor-usability/terminal.js';
import { invokeInstalled, runInstalled, type InstalledCommandFixture } from '../../../acceptance/installed-commands.js';

interface InputReport extends DiagnoseResult {
    diagnostics: DiagnosticReport;
    presentation: PresentationEvidence;
}

export function installedDiagnostics(installed: InstalledCommandFixture, config: string) {
    const run = (args: string[], input?: string) => runInstalled(installed, args, config, input);
    run(['config', 'set-items', 'session-cost']);
    run(['config', 'set', 'padding', '3']);
    const stalledRuntime = join(config, 'Existing file 中文 &.txt');
    writeFileSync(stalledRuntime, 'User data in this file.\n', { mode: 0o600 });
    const files = [rolePath(config, 'display'), rolePath(config, 'settings'), rolePath(config, 'profiles'), stalledRuntime];
    const before = files.map(snapshot);

    const environment = { CLAUDE_STATUSLINE_RUNTIME_DIR: stalledRuntime };
    const localDoctor = invokeInstalled(installed, ['doctor', '--json'], config, '', environment);
    assert.equal(localDoctor.error, undefined);
    assert.equal(localDoctor.status, 1, localDoctor.stdout + localDoctor.stderr);
    const { diagnostics: doctor }: { diagnostics: DiagnosticReport } = JSON.parse(localDoctor.stdout);
    assert.equal(doctor.schema_version, 1);
    assert.equal(doctor.redacted, false);
    const runtime = doctor.checks.find(check => check.code === 'storage_not_directory' && check.target.role === 'runtime-root');
    assert(runtime, 'Doctor must identify the selected external runtime path as a file');
    assert.equal(runtime.target.path, stalledRuntime);
    assert.equal(runtime.severity, 'error');
    assert.equal(runtime.evidence.state, 'invalid');
    assert.equal(runtime.next_action, 'check_storage');
    assert(doctor.probes.some(probe => probe.target.path === stalledRuntime && probe.effect === 'temporary_file' && probe.outcome === 'skipped'));

    const session = 'installed-fixture-private-session';
    const input = { session_id: session, version: '2.1.332' };
    const command = ['diagnose', '--input', '-', '--input-only', '--width', '80'];
    const missing: InputReport = JSON.parse(run([...command, '--json'], JSON.stringify(input)));
    const zeroInput = JSON.stringify({ ...input, cost: { total_cost_usd: 0 } });
    const zero: InputReport = JSON.parse(run([...command, '--json'], zeroInput));
    assert.equal(zero.diagnostics.schema_version, doctor.schema_version);
    for (const [report, state] of [[missing, 'not_observed'], [zero, 'observed']] as const) {
        assert.deepEqual(report.presentation, { input: 'supplied', settings: 'saved', width: 80, padding: 3 });
        assert(report.diagnostics.checks.some(check => check.code === 'observation_' + state &&
            check.target.type_id === 'session-cost' && check.evidence.state === state));
        assert(report.instances.find(item => item.type_id === 'session-cost')?.evidence.some(evidence =>
            evidence.fields.some(field => field.path === 'cost.total_cost_usd' && field.status === state)));
    }
    const sharedText = run([...command, '--redact'], zeroInput);
    const shared: { diagnostics: DiagnosticReport } = JSON.parse(sharedText);
    assert.deepEqual(Object.keys(shared), ['diagnostics']);
    assert.equal(shared.diagnostics.redacted, true);
    assert(!sharedText.includes(session));
    assert(shared.diagnostics.checks.some(check => check.code === 'observation_observed' && check.target.type_id === 'session-cost'));
    assert(shared.diagnostics.checks.every(check => check.target.path === undefined && check.target.id === undefined && check.evidence.details === undefined));
    assert.deepEqual(files.map(snapshot), before, 'The installed diagnostics must preserve the files and modes');

    return { runtime_file: runtime.code, invalid_runtime_probe: 'skipped', missing_cost: 'not_observed', observed_zero_cost: 'observed',
        geometry: zero.presentation, report_schema: doctor.schema_version, redacted_paths_and_evidence: true, configuration_preserved: true };
}
