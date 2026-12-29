import { diagnosticInputFile, parseDiagnosticInput } from './input.js';
import { resolve } from 'node:path';
import type { DiagnoseResult } from '@fbincon/statusline-core/contracts/ui';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { inputFindings, type DiagnosticProbe, type DiagnosticTarget } from '@fbincon/statusline-core/diagnostics/report';
import { presentationDetails, presentationEvidence, type PresentationEvidence } from '@fbincon/statusline-core/editor/preview-evidence';
import { t, type Language } from '@fbincon/statusline-core/i18n/messages';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { CACHE_CAUSES } from '@fbincon/statusline-core/rendering/host-fields';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { readLimitedInput } from '@fbincon/statusline-platform/input';
import { MAX_DIAGNOSTIC_BYTES } from '@fbincon/statusline-platform/diagnostic-files';
import { configDirectoryArgument } from '../config/arguments.js';
import { layoutOf, withLayout } from '../config/layout.js';
import type { ConfigurationService } from '../config/service.js';
import type { RuntimeContext } from '../runtime/context.js';
import { diagnosisAdapter, diagnosticSnapshot } from './service.js';
import { diagnosticReport, reportDiagnosticFailure, requestTarget, runDiagnosticProbe } from './report.js';

type DiagnosisReport = DiagnoseResult & { presentation?: PresentationEvidence };

function diagnosticStdin(injected?: () => string): Record<string, unknown> {
    if (injected) return parseDiagnosticInput(injected());
    const bytes = readLimitedInput(MAX_DIAGNOSTIC_BYTES);
    if (bytes.length > MAX_DIAGNOSTIC_BYTES)
        throw new ConfigError('diagnose.error.size', {}, 'invalid_request');
    return parseDiagnosticInput(decodeUtf8(bytes));
}

function argumentsFor(args: readonly string[]) {
    const values: Record<string, string | boolean> = {};
    for (let i = 0; i < args.length; i++) {
        const raw = args[i]!, eq = raw.indexOf('='), key = eq < 0 ? raw : raw.slice(0, eq);
        if (Object.hasOwn(values, key) || !['--input', '--scope', '--width', '--observed-at', '--config-dir', '--json', '--redact', '--input-only'].includes(key))
            throw new ConfigError('diagnose.error.argument', { value: raw }, 'invalid_request');
        if (key === '--config-dir') {
            try {
                const option = configDirectoryArgument(args, i)!;
                values[key] = option.value;
                i += option.count - 1;
            } catch {
                throw new ConfigError('diagnose.error.argument', { value: raw }, 'invalid_request');
            }
        } else if (key === '--json' || key === '--redact' || key === '--input-only') {
            if (eq >= 0) throw new ConfigError('diagnose.error.argument', { value: raw }, 'invalid_request');
            values[key] = true;
        } else {
            const value = eq < 0 ? args[++i] : raw.slice(eq + 1);
            if (!value || value.startsWith('--')) throw new ConfigError('diagnose.error.argument', { value: raw }, 'invalid_request');
            values[key] = value;
        }
    }
    if (typeof values['--input'] !== 'string') throw new ConfigError('diagnose.error.required', {}, 'invalid_request');
    return values;
}
export function diagnosticText(result: DiagnosisReport, language: Language): string {
    const tr = (key: string, params: Record<string, unknown> = {}) => t('diagnose.' + key, language, params);
    const lines = [tr('title'), ...presentationDetails(result.presentation, language),
        tr('source', { value: result.source }), tr('times', { input: result.observed_at ?? tr('unknown'), now: result.diagnosed_at }),
        tr('identity', { session: result.session_id ?? tr('unknown'), prompt: result.prompt_id ?? tr('unknown') }), tr('output', { width: result.width }),
        ...result.output.map(row => row.spans.map(span => span.text).join(''))];
    if (result.scope_label_condition) lines.push(tr('scope.' + result.scope_label_condition));
    for (const item of result.instances) {
        lines.push('', `${t('items.' + result.scope + '.' + item.type_id + '.label', language)} (${item.id})`);
        for (const reason of item.reasons) lines.push('  ' + t('explain.reason.' + reason.code, language));
        for (const observation of item.evidence) {
            lines.push('  ' + tr('evidence', { source: observation.source, scope: observation.scope, status: tr('status.' + observation.status), time: observation.observed_at ?? tr('unknown'), freshness: tr('freshness.' + observation.freshness) }));
            for (const field of observation.fields) lines.push('    ' + field.path + ': ' + tr('status.' + field.status));
        }
        for (const row of item.rows) {lines.push('  ' + row.row_id + ': ' + tr('layout.' + row.outcome) + (row.truncated ? ' · ' + tr('layout.truncated') : ''));for(const reason of row.style_reasons??[])lines.push('  '+t('explain.style.'+reason.code,language)+(reason.owner_id?' ('+reason.owner_id+')':''));}
    }
    const tree = result.host_fields.worktree, miss = result.host_fields.cache_miss;
    if (result.configuration) lines.push(t('profiles.resolution', language, {
        name: result.configuration.profile_name ?? t('profiles.user', language), root: result.configuration.project_root ?? '—',
        reason: t('profiles.reason.' + result.configuration.reason, language) }));
    lines.push('', tr('worktree', { session: tree.session_name ?? tr('unknown'), git: tree.git_name ?? tr('unknown'), selected: tree.selected_source ?? tr('unknown') }));
    lines.push(tr('cache', { status: tr('status.' + miss.status), time: miss.last_miss_at === null ? tr('unknown') : String(miss.last_miss_at) }));
    for (const cause of miss.causes) lines.push('  ' + ((CACHE_CAUSES as readonly string[]).includes(cause) ? t('statusline.cache.cause.' + cause, language) : t('statusline.cache.cause.unknown', language, { value: cause })));
    for (const field of ['tools_added', 'tools_removed', 'system_char_delta'] as const) if (miss[field] !== null) lines.push('  ' + tr('cache.' + field, { value: miss[field] }));
    lines.push('', tr('limits'));
    return lines.join('\n') + '\n';
}
export async function diagnosticCommand(args: readonly string[], service: ConfigurationService, language: Language,
    output: (text: string) => void, errors: (text: string) => void, options: { stdin?: () => string; runtime?: RuntimeContext; now?: () => number } = {}): Promise<number> {
    const redacted = args.some(arg => arg === '--redact' || arg.startsWith('--redact='));
    const json = redacted || args.some(arg => arg === '--json' || arg.startsWith('--json='));
    const probes: DiagnosticProbe[] = [];
    let target = requestTarget;
    try {
        const values = argumentsFor(args), path = values['--input'] as string;
        const width = values['--width'];
        if (typeof width === 'string' && !/^\d+$/u.test(width)) throw new ConfigError('errors.protocol.width_must_be_an_integer_from_2', {}, 'invalid_request');
        const inputTarget: DiagnosticTarget = path === '-' ? { kind: 'input', role: 'stdin' }
            : { kind: 'input', role: 'input-file', path: resolve(path) };
        target = inputTarget;
        const input = runDiagnosticProbe(probes, 'read_local', inputTarget, () => path === '-'
            ? diagnosticStdin(options.stdin)
            : diagnosticInputFile(path).input);
        const adapter = await diagnosisAdapter(service, options);
        const { configDir } = service.context;
        const configTarget: DiagnosticTarget = { kind: 'configuration', role: 'configuration-root', path: configDir };
        target = configTarget;
        const result = withLayout(configDir, layoutOf(configDir), () => {
            const selected = runDiagnosticProbe(probes, 'read_local', configTarget, () => diagnosticSnapshot(service, input));
            const includeLocal = values['--input-only'] !== true;
            const observe = () => adapter({ draft: selected.draft, input, scope: values['--scope'] ?? 'main', width: width === undefined ? 120 : Number(width),
                source: inputTarget.path ?? 'stdin', observed_at: values['--observed-at'] ?? null, include_local: includeLocal });
            const observations: DiagnosticTarget = { kind: 'input', role: 'observations' };
            const result = includeLocal ? runDiagnosticProbe(probes, 'read_local', observations, observe) : observe();
            if (!includeLocal) probes.push({ effect: 'read_local', outcome: 'skipped', target: observations });
            return { ...result, configuration: selected.configuration,
                presentation: presentationEvidence('supplied', 'saved', result.scope, result.width, selected.draft.host.padding) };
        });
        if (json) {
            const diagnostics = diagnosticReport('diagnose', language, redacted, inputFindings(result, inputTarget, configDir), probes);
            output(pythonJson(redacted ? { diagnostics } : { ...result, diagnostics }, { ensureAscii: false, indent: 2 }) + '\n');
        } else output(diagnosticText(result, language));
        return 0;
    } catch (error) {
        return reportDiagnosticFailure(error, language, output, errors, json, { command: 'diagnose', target, redacted, probes });
    }
}
