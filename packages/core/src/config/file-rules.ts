/** Stable storage roles for the current layout. No environment or filesystem reads here.
 * A tree's bound applies per file. Dedicated readers can impose a smaller field or size limit.
 * Old paths stay valid until an explicit migration owns both the old and new writers. */
export type FileRoot = 'config' | 'runtime' | 'cache' | 'prefix' | 'package';
type Owner = 'product' | 'claude' | 'npm';
type Lifecycle = 'configuration' | 'preference' | 'integration' | 'session' | 'cache' | 'recovery' | 'coordination' | 'distribution';
type Publication = 'transaction' | 'atomic' | 'lock' | 'snapshot' | 'read-only';

// These describe publication. Format-specific parsers own their reading ranges,
// duplicate/unknown-field rules and historical timestamp units. Never re-encode on read.
export const FILE_FORMATS = {
    configuration: { encoding: 'utf8', newline: 'lf', timestamps: 'schema' },
    record: { encoding: 'utf8', newline: 'schema', timestamps: 'schema' },
    journal: { encoding: 'utf8', newline: 'lf', timestamps: 'iso-8601' },
    snapshot: { encoding: 'bytes', newline: 'preserve', timestamps: 'preserve' },
    bundle: { encoding: 'bytes', newline: 'preserve', timestamps: 'preserve' },
    lock: { encoding: 'bytes', newline: 'none', timestamps: 'none' },
} as const;
export const PRIVATE_FILE_MODE = 0o600;
export const PRIVATE_DIRECTORY_MODE = 0o700;
export const DEFAULT_RUNTIME_DIRECTORY = 'statusline_runtime';
export const PRODUCT_ROOT = 'claude-statusline';
export type Layout = 'legacy' | 'current';
export const CONFIGURATION_LIMIT = 32 * 1024 * 1024;
const MiB = 1024 * 1024;
const KiB = 1024;

export interface FileRule {
    readonly root: FileRoot;
    readonly path: string;
    readonly tree: boolean;
    readonly owner: Owner;
    readonly lifecycle: Lifecycle;
    readonly write: Publication;
    readonly format: keyof typeof FILE_FORMATS;
    readonly maxBytes: number;
    readonly watch?: 'settings' | 'sources';
}

function config<const P extends string>(path: P, maxBytes: number, watch?: FileRule['watch'], owner: Owner = 'product') {
    return { root: 'config', path, tree: false, owner, lifecycle: 'configuration',
        write: 'transaction', format: 'configuration', maxBytes, watch } as const;
}
function preference<const P extends string>(path: P, maxBytes = MiB) {
    return { ...config(path, maxBytes), lifecycle: 'preference' } as const;
}
function resource<const P extends string>(path: P) {
    return { ...config(path, CONFIGURATION_LIMIT), lifecycle: 'integration', tree: true, format: 'bundle' } as const;
}
export const MOD_LOCATIONS = {
    native: { name: 'statusline-native', marketplace: 'claude-statusline-local' },
    runtime: { name: 'statusline-runtime', marketplace: 'claude-statusline-runtime-local' },
    agentRows: { name: 'statusline-agent-rows', marketplace: 'claude-statusline-agent-rows-local' },
} as const;

export function modCachePath(mod: { name: string; marketplace: string }): string {
    return 'plugins/cache/' + mod.marketplace + '/' + mod.name;
}
function installedMod(mod: typeof MOD_LOCATIONS[keyof typeof MOD_LOCATIONS]) {
    return { ...resource(modCachePath(mod)), owner: 'claude', write: 'read-only' } as const;
}
function pluginRegistry(path: string) {
    return { ...config(path, CONFIGURATION_LIMIT, undefined, 'claude'), lifecycle: 'integration',
        write: 'read-only', format: 'record' } as const;
}
function state<const P extends string>(root: FileRoot, path: P, lifecycle: Lifecycle, maxBytes: number, tree = true) {
    return { root, path, tree, owner: 'product', lifecycle, write: 'atomic', format: 'record', maxBytes } as const;
}
function lock<const P extends string>(root: FileRoot, path: P) {
    return { ...state(root, path, 'coordination', 0, false), write: 'lock', format: 'lock' } as const;
}

export const FILE_RULES = {
    // The selection and interrupted migration are always found in the same
    // place. Locating either must not depend on knowing the active layout.
    layout: state('config', PRODUCT_ROOT + '/layout.json', 'integration', MiB, false),
    migration: { ...state('config', PRODUCT_ROOT + '/recovery/migration.json', 'recovery', 16 * MiB, false), format: 'journal' },
    'runtime-locks': { ...state('config', PRODUCT_ROOT + '/run/locks', 'coordination', 0), write: 'lock', format: 'lock' },
    settings: config('settings.json', CONFIGURATION_LIMIT, 'settings', 'claude'),
    display: config('claude-statusline.json', CONFIGURATION_LIMIT, 'settings'),
    profiles: config('claude-statusline-profiles.json', CONFIGURATION_LIMIT, 'settings'),
    sources: config('claude-statusline-sources.json', MiB, 'sources'),
    'external-editor': preference('claude-statusline-features.json'),
    'native-editor': preference('claude-statusline-native.json'),
    collection: preference('claude-statusline-runtime.json'),
    'ui-language': preference('statusline-ui.json'),
    shortcuts: preference('statusline-shortcuts.json', 16 * KiB),
    'config-skill': resource('skills/statusline-config'),
    'editor-skill': resource('skills/statusline-configure'),
    'native-mod': resource(MOD_LOCATIONS.native.name),
    'runtime-mod': resource(MOD_LOCATIONS.runtime.name),
    'agent-rows-mod': resource(MOD_LOCATIONS.agentRows.name),
    'native-cache': installedMod(MOD_LOCATIONS.native),
    'runtime-cache': installedMod(MOD_LOCATIONS.runtime),
    'agent-rows-cache': installedMod(MOD_LOCATIONS.agentRows),
    'plugin-registry': pluginRegistry('plugins/installed_plugins.json'),
    'marketplace-registry': pluginRegistry('plugins/known_marketplaces.json'),
    binding: { ...config('statusline_runtime/installation.json', 64 * KiB), lifecycle: 'integration' },
    'statusline-takeover': { ...config('statusline_runtime/statusline-takeover.json', 16 * KiB), lifecycle: 'integration' },
    'plugin-preferences': { ...config('statusline_runtime/plugin-preferences.json', 64 * KiB), lifecycle: 'integration' },
    'plugin-evidence': state('config', 'statusline_runtime/plugin-evidence.json', 'session', 64 * KiB, false),
    'agent-route': { ...config('statusline_runtime/agent-row-route.json', 64 * KiB, 'settings'), lifecycle: 'integration' },
    'agent-evidence': state('config', 'statusline_runtime/agent-row-evidence.json', 'session', 64 * KiB, false),
    'config-lock': lock('config', 'statusline_runtime/install.lock'),
    'admin-lock': lock('config', 'statusline_runtime/admin.lock'),
    'editor-bridge': state('config', 'statusline_runtime/slash_tui', 'coordination', MiB),
    'source-state': state('config', 'statusline_runtime/sources', 'coordination', MiB),
    'source-observations': state('config', 'statusline_runtime/sources/observations', 'cache', MiB),
    'source-jobs': state('config', 'statusline_runtime/sources/jobs', 'session', MiB),
    transactions: { ...state('config', 'statusline_runtime/transactions', 'recovery', 4 * MiB), format: 'journal' },
    backups: { ...state('config', 'backups/statusline', 'recovery', CONFIGURATION_LIMIT), write: 'snapshot', format: 'snapshot' },
    'package-state': state('config', 'statusline_runtime/package-management', 'recovery', CONFIGURATION_LIMIT),
    turns: state('runtime', 'turns', 'session', CONFIGURATION_LIMIT),
    submissions: state('runtime', 'submission-index', 'session', MiB),
    'active-subagents': state('runtime', 'active-subagents', 'session', MiB),
    'session-effort': state('runtime', 'session-effort', 'cache', 512 * KiB),
    live: state('runtime', 'live', 'session', CONFIGURATION_LIMIT),
    'agent-durations': state('runtime', 'agent-durations', 'session', CONFIGURATION_LIMIT),
    usage: state('cache', 'statusline_usage_v2', 'session', CONFIGURATION_LIMIT),
    'legacy-usage': { ...state('cache', 'statusline_state.json', 'session', CONFIGURATION_LIMIT, false), write: 'read-only' },
    'git-cache': state('cache', 'git_cache', 'cache', MiB),
    'prefix-lock': lock('prefix', '.claude-statusline-install.lock'),
    'prefix-bindings': state('prefix', '.claude-statusline-bindings', 'integration', 64 * KiB),
    'package-reservation': state('prefix', '.claude-statusline-operation.json', 'coordination', 64 * KiB, false),
    'editor-reservation': state('prefix', '.claude-statusline-editor-operation.json', 'coordination', 64 * KiB, false),
    'npm-manifest': { ...state('package', 'package.json', 'distribution', MiB, false), owner: 'npm', write: 'read-only' },
} as const satisfies Record<string, FileRule>;

export type FileRole = keyof typeof FILE_RULES;
export const FILE_ROLES = Object.keys(FILE_RULES) as FileRole[];
export function fileRule(role: FileRole): FileRule { return FILE_RULES[role]; }

/** The original names are also the logical keys in existing snapshots and
 * package compatibility records. Never use display names or a blanket string
 * replacement to distinguish plugin sources from runtime state. */
const locations = {
    display: 'config/display.json',
    profiles: 'config/profiles.json',
    sources: 'config/sources.json',
    'external-editor': 'config/external-editor.json',
    'native-editor': 'config/native-editor.json',
    collection: 'config/collection.json',
    'ui-language': 'config/ui-language.json',
    shortcuts: 'config/shortcuts.json',
    'native-mod': 'marketplaces/' + MOD_LOCATIONS.native.name,
    'runtime-mod': 'marketplaces/' + MOD_LOCATIONS.runtime.name,
    'agent-rows-mod': 'marketplaces/' + MOD_LOCATIONS.agentRows.name,
    binding: 'state/integration/binding.json',
    'statusline-takeover': 'state/integration/statusline-takeover.json',
    'plugin-preferences': 'state/integration/plugin-preferences.json',
    'plugin-evidence': 'state/integration/plugin-evidence.json',
    'agent-route': 'state/integration/agent-row-route.json',
    'agent-evidence': 'state/integration/agent-row-evidence.json',
    'config-lock': 'run/locks/install.lock',
    'admin-lock': 'run/locks/admin.lock',
    'editor-bridge': 'run/external-editor',
    'source-state': 'state/sources',
    'source-observations': 'state/sources/observations',
    'source-jobs': 'state/sources/jobs',
    transactions: 'recovery/transactions',
    backups: 'recovery/backups',
    'package-state': 'recovery/packages',
    turns: 'state/sessions/turns',
    submissions: 'state/sessions/submission-index',
    'active-subagents': 'state/sessions/active-subagents',
    'session-effort': 'state/sessions/session-effort',
    live: 'state/live-observations',
    'agent-durations': 'state/sessions/agent-durations',
    usage: 'state/usage',
    'legacy-usage': 'state/usage/legacy-state.json',
    'git-cache': 'cache/git',
} as const satisfies Partial<Record<FileRole, string>>;

/** Paths are relative to the Claude directory, except for prefix and package
 * files. A separately selected runtime root keeps its own original names. */
export function roleRelative(role: FileRole, layout: Layout): string {
    if (layout === 'current' && Object.hasOwn(locations, role))
        return PRODUCT_ROOT + '/' + locations[role as keyof typeof locations];
    const rule = fileRule(role);
    return rule.root === 'runtime' ? DEFAULT_RUNTIME_DIRECTORY + '/' + rule.path : rule.path;
}

const names = new Map<string, string>(), originals = new Map<string, string>();
const oldTrees = new Set<string>(), newTrees = new Set<string>();
for (const role of FILE_ROLES) {
    const old = roleRelative(role, 'legacy'), current = roleRelative(role, 'current');
    if (old === current) continue;
    names.set(old, current);
    originals.set(current, old);
    if (fileRule(role).tree) {
        oldTrees.add(old);
        newTrees.add(current);
    }
}
const oldLedger = FILE_RULES.usage.path + '/state.json', ledger = roleRelative('usage', 'current') + '/ledger.json';
names.set(oldLedger, ledger);
originals.set(ledger, oldLedger);

function translate(name: string, mapping: ReadonlyMap<string, string>, trees: ReadonlySet<string>): string {
    const exact = mapping.get(name);
    if (exact !== undefined) return exact;
    for (let i = name.lastIndexOf('/'); i > 0; i = name.lastIndexOf('/', i - 1)) {
        const base = name.slice(0, i);
        if (trees.has(base)) return mapping.get(base)! + name.slice(i);
    }
    return name;
}

export function layoutRelative(layout: Layout, name: string): string {
    return layout === 'current' ? translate(name, names, oldTrees) : name;
}
export function legacyName(relative: string): string { return translate(relative, originals, newTrees); }

/** Only exact file targets can enter a recovery transaction via this set.
 * A bundle is a tree with a narrower, per-resource allowlist, never a wildcard. */
const fixed = new Map<string, FileRule>();
for (const role of FILE_ROLES) {
    const rule = fileRule(role);
    if (rule.root === 'config' && !rule.tree && rule.write === 'transaction') {
        fixed.set(rule.path, rule);
        fixed.set(roleRelative(role, 'current'), rule);
    }
}
export function transactionFile(relative: string): FileRule | undefined { return fixed.get(relative); }
