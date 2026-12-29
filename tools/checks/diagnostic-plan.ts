/** Read-only preview. The hosted planner uses this same inventory before any build. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { AGENT_ROW_HOSTS, HOSTS, TARGETS } from './runtime-inputs.ts';

const runtimeKinds = [
    'install-smoke', 'installed', 'installed-language', 'history', 'history-short',
    'terminal', 'runtime', 'process', 'filesystem', 'pty',
] as const;
const officialKinds = ['host-install', 'host-history', 'host-history-short', 'native-capacity'] as const;
export type DiagnosticKind = typeof runtimeKinds[number] | typeof officialKinds[number]
    | 'agent-rows' | 'platform' | 'windows-source' | 'windows-supervisor' | 'macos-process'
    | 'performance' | 'language';
const sourceOnly = new Set<DiagnosticKind>([
    'runtime', 'platform', 'process', 'filesystem', 'pty', 'windows-source',
    'windows-supervisor', 'macos-process', 'native-capacity',
]);
const nodeSelectors = ['dev', '22.0.0', '22.x', '24.0.0', '24.x'];
export const MAX_TARGETS = 3;
export const MAX_MACOS = 2;
export const PERFORMANCE_BASE = '09ceaca6cb2c530f6f6e58e90ef3b4f68ae0000d';

export interface DiagnosticTarget {
    id: string;
    kind: DiagnosticKind;
    os: string;
    arch: string;
    host_arch: string;
    selector: string;
    host: string;
    package: boolean;
    history: 'none' | 'short' | 'full';
}

function historyDepth(kind: DiagnosticKind): DiagnosticTarget['history'] {
    if (kind === 'history' || kind === 'host-history') return 'full';
    if (kind === 'history-short' || kind === 'host-history-short') return 'short';
    return 'none';
}

/** Each ID names exactly one invocation. A stage, version or architecture is never inferred from another ID. */
export function diagnosticCatalog(): Map<string, DiagnosticTarget> {
    const catalog = new Map<string, DiagnosticTarget>();
    for (const { os, arch, host_arch = arch } of TARGETS) {
        const add = (kind: DiagnosticKind, selector = 'dev', host = '') => {
            const id = [kind, os, ...(kind === 'performance' ? [] : [host || selector])].join('/');
            assert(!catalog.has(id), 'Duplicate diagnostic ID: ' + id);
            catalog.set(id, {
                id, kind, os, arch, host_arch, selector, host,
                package: !sourceOnly.has(kind), history: historyDepth(kind),
            });
        };
        for (const selector of nodeSelectors) {
            for (const kind of runtimeKinds) add(kind, selector);
            if (os.startsWith('windows-')) add('windows-source', selector);
            if (os.startsWith('macos-')) add('macos-process', selector);
        }
        add('platform');
        if (os.startsWith('windows-')) add('windows-supervisor');
        if (os === 'windows-11-arm') add('windows-source', '22.23.4');

        for (const { claude } of HOSTS.filter(row => row.os === os)) {
            for (const kind of officialKinds) add(kind, 'dev', claude);
            if (AGENT_ROW_HOSTS.some(version => version === claude)) add('agent-rows', 'dev', claude);
        }
        if (['ubuntu-24.04', 'windows-2025', 'macos-15'].includes(os)) add('performance');
        if (['ubuntu-24.04', 'macos-15-intel', 'windows-11-arm'].includes(os)) add('language');
        if (os === 'windows-11-arm') add('language', '22.0.0');
    }
    return catalog;
}

export interface DiagnosticRequest {
    targets: string;
    reason?: string;
}

export function diagnosticPlan(request: DiagnosticRequest) {
    const { targets, reason = '' } = request;
    assert(typeof targets === 'string' && targets.length <= 1024, 'Expected a short list of target IDs');
    assert(typeof reason === 'string' && reason.length <= 240 && !/[\x00-\x1f\x7f]/u.test(reason),
        'Use a single line of up to 240 characters for the reason');
    const ids = targets.trim() ? targets.trim().split(/,|\r?\n/u).map(id => id.trim()) : [];
    assert(ids.length <= MAX_TARGETS, 'Select at most ' + MAX_TARGETS + ' verification jobs');
    assert(new Set(ids).size === ids.length, 'Duplicate diagnostic target');
    const catalog = diagnosticCatalog();
    const selected = ids.map((id, index) => {
        const target = catalog.get(id);
        assert(target, 'Unsupported diagnostic target #' + (index + 1) + '. Use npm run ci:diagnose -- --list');
        return target;
    });
    const macos = selected.filter(target => target.os.startsWith('macos-')).length;
    assert(macos <= MAX_MACOS, 'Select at most ' + MAX_MACOS + ' macOS jobs');
    assert(macos < 2 || reason.trim(), 'Explain the need for a second macOS job with --reason');
    const candidate = selected.some(target => target.package);
    const baseline = selected.some(target => target.kind === 'performance');
    const history = selected.some(target => target.history === 'full') ? 'full'
        : selected.some(target => target.history === 'short') ? 'short' : 'none';
    return {
        promotable: false,
        preparation_jobs: selected.length ? 1 : 0,
        verification_jobs: selected.length,
        macos_jobs: macos,
        candidate, baseline, history,
        targets: selected,
    };
}

export type DiagnosticPlan = ReturnType<typeof diagnosticPlan>;
export type FrozenTarget = DiagnosticTarget & { node: string; artifact: string };

/** Resolve moving selectors once per dispatch. Reject aliases of the same physical job. */
export function freezeTargets(plan: DiagnosticPlan, development: string, versions: Record<string, string>): FrozenTarget[] {
    assert.match(development, /^24\.\d+\.\d+$/u);
    const seen = new Set<string>();
    return plan.targets.map(target => {
        const { selector } = target;
        const node = selector === 'dev' ? development : selector.endsWith('.x') ? versions[selector] : selector;
        assert(node && /^(22|24)\.\d+\.\d+$/u.test(node) &&
            (selector === 'dev' || node.split('.')[0] === selector.split('.')[0]), 'Invalid frozen Node for ' + target.id);
        const key = [target.kind, target.os, target.host, node].join('/');
        assert(!seen.has(key), 'Two selectors resolve to the same job: ' + key);
        seen.add(key);
        return { ...target, node, artifact: 'diagnostic-' + target.id.replaceAll('/', '-') };
    });
}

function preview() {
    const { values } = parseArgs({ options: {
        list: { type: 'boolean' }, kind: { type: 'string' }, targets: { type: 'string' },
        reason: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    } });
    if (values.help) {
        console.log([
            'Preview CI diagnostics offline. This command never starts a workflow.',
            '  npm run ci:diagnose -- --list [--kind host-install]',
            '  npm run ci:diagnose -- --targets ID[,ID...] [--reason TEXT]',
            'Select up to ' + MAX_TARGETS + ' targets and explain a second macOS job.',
            'For example, use --targets host-install/windows-2025/2.1.332',
        ].join('\n'));
    } else if (values.list) {
        assert(!values.targets && !values.reason, 'List targets separately from preview');
        const rows = [...diagnosticCatalog().values()].filter(target => !values.kind || target.kind === values.kind);
        assert(rows.length, 'Unknown diagnostic kind');
        console.log(rows.map(row => row.id).join('\n'));
    } else {
        assert(!values.kind, 'Use --kind with --list');
        const plan = diagnosticPlan({
            targets: values.targets ?? '', reason: values.reason,
        });
        const development = readFileSync('.node-version', 'utf8').trim();
        const moving = [...new Set(plan.targets.map(target => target.selector).filter(id => id.endsWith('.x')))];
        console.log(JSON.stringify({ ...plan, development, resolve_on_dispatch: moving }, null, 2));
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    try {
        preview();
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
