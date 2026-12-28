import {
    PACKAGE_BUILD_STATES, PACKAGE_LOCATION_SOURCES, PACKAGE_LOCATION_STATES, PACKAGE_PLUGIN_ACTIONS, PACKAGE_PLUGIN_STAGE_STATES,
    type PackageReviewRequest,
} from '../contracts/ui.js';
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === 'string' && value.length <= 8192 && !/[\p{Cc}\p{Cs}]/u.test(value);
const nullable = (value: unknown) => value === null || string(value);
const exact = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).sort().join(',') === keys.sort().join(',');
const optional = (value: Record<string, unknown>, keys: readonly string[]) => keys.filter(key => Object.hasOwn(value, key));
const strings = (value: unknown, limit = 128) => Array.isArray(value) && value.length <= limit && value.every(string);
// Integration receipts include the full inventory of each managed marketplace.
const transactionPaths = (value: unknown) => strings(value, 4096);
const channel = (value: unknown) => value === null || value === 'latest' || value === 'beta';
const digest = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
const integrity = (value: unknown) => typeof value === 'string' && /^sha512-[A-Za-z0-9+/]{86}==$/u.test(value);
const nonempty = (value: unknown) => string(value) && value.length > 0;
const choice = (value: unknown, choices: readonly string[]) => typeof value === 'string' && choices.includes(value);
const observedAt = (value: unknown) => value === null || typeof value === 'number' && Number.isFinite(value) &&
    value >= 0 && value <= 8_640_000_000_000_000;
const actions = (value: unknown) => Array.isArray(value) && value.length <= 32 &&
    value.every(action => choice(action, PACKAGE_PLUGIN_ACTIONS));

export function isPackageRequest(value: unknown): value is PackageReviewRequest {
    return object(value) && exact(value, [
        'action', 'prefix', 'expected_revision', 'target', 'channel', 'backup_id', 'expected_integrity',
        ...optional(value, ['installation_details']),
    ]) && (!Object.hasOwn(value, 'installation_details') || value.installation_details === true) &&
        ['check', 'update', 'rollback', 'recover-package', 'restore-config'].includes(String(value.action)) && nonempty(value.prefix) &&
        digest(value.expected_revision) && nullable(value.target) &&
        (value.target === null || /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(String(value.target))) && channel(value.channel) &&
        nullable(value.backup_id) && (value.backup_id === null || /^pkg-[0-9a-f-]{36}$/u.test(String(value.backup_id))) &&
        (value.expected_integrity === null || integrity(value.expected_integrity)) &&
        !(value.target && value.channel) &&
        (value.action !== 'restore-config' || !!value.backup_id && value.target === null && value.channel === null) &&
        (['check', 'update'].includes(String(value.action)) || value.channel === null);
}

function build(value: Record<string, unknown>): boolean {
    return choice(value.state, PACKAGE_BUILD_STATES) && (value.inventory_sha256 === null || digest(value.inventory_sha256));
}

function pluginReviews(value: unknown): boolean {
    return Array.isArray(value) && value.length <= 3 && value.every(plugin => object(plugin) && exact(plugin, [
        'plugin', 'requested', 'hostDisabled', 'compatibility', 'registration', 'source', 'cache', 'loadedAt', 'usedAt', 'actions',
    ]) && nonempty(plugin.plugin) && typeof plugin.requested === 'boolean' && typeof plugin.hostDisabled === 'boolean' &&
        choice(plugin.compatibility, ['compatible', 'suspended', 'unknown']) &&
        choice(plugin.registration, ['present', 'absent', 'unverified']) &&
        ['source', 'cache'].every(key => choice(plugin[key], ['current', 'different', 'absent', 'unverified'])) &&
        observedAt(plugin.loadedAt) && observedAt(plugin.usedAt) && actions(plugin.actions)) &&
        new Set(value.map(plugin => plugin.plugin)).size === value.length;
}

function installation(value: unknown): boolean {
    return object(value) && exact(value, [
        'state', 'inventory_sha256', 'node', 'bound_node', 'registry', 'integrity', 'locations', 'shared_bindings',
        'shared_bindings_verified', 'migration_needed',
        ...optional(value, ['plugins', 'shared_bindings_unavailable', 'shared_bindings_detached', 'shared_bindings_incomplete']),
    ]) && build(value) && nonempty(value.node) && nullable(value.bound_node) && nullable(value.registry) &&
        (value.integrity === null || integrity(value.integrity)) &&
        Array.isArray(value.locations) && value.locations.length <= PACKAGE_LOCATION_SOURCES.length &&
        value.locations.every(location => object(location) && exact(location, ['source', 'prefix', 'entry', 'state']) &&
            choice(location.source, PACKAGE_LOCATION_SOURCES) && choice(location.state, PACKAGE_LOCATION_STATES) &&
            nullable(location.prefix) && nullable(location.entry)) &&
        new Set(value.locations.map(location => location.source)).size === value.locations.length &&
        Array.isArray(value.shared_bindings) && value.shared_bindings.length <= 128 &&
        value.shared_bindings.every(binding => object(binding) && exact(binding, ['config_dir', 'node', 'entry', 'backend_version']) &&
            Object.values(binding).every(nonempty)) &&
        new Set(value.shared_bindings.map(binding => binding.config_dir)).size === value.shared_bindings.length &&
        typeof value.shared_bindings_verified === 'boolean' && typeof value.migration_needed === 'boolean' &&
        ['shared_bindings_unavailable', 'shared_bindings_detached'].every(key => {
            if (!Object.hasOwn(value, key)) return true;
            const roots = value[key];
            return Array.isArray(roots) && roots.length <= 128 && roots.every(nonempty) && new Set(roots).size === roots.length;
        }) && (!Object.hasOwn(value, 'shared_bindings_incomplete') || typeof value.shared_bindings_incomplete === 'boolean') &&
        (!Object.hasOwn(value, 'plugins') || pluginReviews(value.plugins));
}

function integrationReview(value: unknown): boolean {
    return object(value) && exact(value, [
        'files', 'settings_fields', 'backups', 'plugins', 'collection', 'restart_required', 'host_verified',
        ...optional(value, ['plugin_reviews']),
    ]) && transactionPaths(value.files) && transactionPaths(value.backups) &&
        ['settings_fields', 'plugins', 'collection'].every(key => strings(value[key])) &&
        typeof value.restart_required === 'boolean' && typeof value.host_verified === 'boolean' &&
        (!Object.hasOwn(value, 'plugin_reviews') || pluginReviews(value.plugin_reviews));
}

function history(value: unknown): boolean {
    return object(value) && exact(value, ['id', 'version', 'created', 'stage', 'backup', 'running']) && string(value.id) && nullable(value.version) &&
        nullable(value.created) && string(value.stage) && ['verified', 'missing', 'invalid'].includes(String(value.backup)) &&
        (value.running === null || typeof value.running === 'boolean');
}
function review(value: unknown): boolean {
    return object(value) && exact(value, [
        'action', 'current', 'target', 'prefix', 'entry', 'config_dir', 'channel', 'registry', 'integrity', 'node_engine',
        'host', 'artifact_verified', 'compatible', 'reasons', 'configuration_conflicts', 'backup_id', 'files',
        ...optional(value, ['installation', 'target_build', 'unchanged', 'replace_build', 'changes']),
    ]) &&
        ['check', 'update', 'rollback', 'recover-package', 'restore-config'].includes(String(value.action)) &&
        ['current', 'target', 'entry', 'registry', 'integrity', 'node_engine', 'host', 'backup_id'].every(key => nullable(value[key])) &&
        string(value.prefix) && string(value.config_dir) && channel(value.channel) && typeof value.artifact_verified === 'boolean' && typeof value.compatible === 'boolean' &&
        strings(value.reasons) && strings(value.configuration_conflicts) && strings(value.files) &&
        (!Object.hasOwn(value, 'installation') || installation(value.installation)) &&
        (!Object.hasOwn(value, 'target_build') || object(value.target_build) &&
            exact(value.target_build, ['state', 'inventory_sha256']) && build(value.target_build)) &&
        (!Object.hasOwn(value, 'unchanged') || typeof value.unchanged === 'boolean') &&
        (!Object.hasOwn(value, 'replace_build') || typeof value.replace_build === 'boolean') &&
        (value.replace_build !== true || value.unchanged !== true && nonempty(value.current) && nonempty(value.target)) &&
        (!Object.hasOwn(value, 'changes') || integrationReview(value.changes));
}
function integrationProgress(value: unknown): boolean {
    return object(value) && exact(value, ['files', 'backups', 'plugins']) && transactionPaths(value.files) && transactionPaths(value.backups) &&
        Array.isArray(value.plugins) && value.plugins.length <= 3 && value.plugins.every(plugin => object(plugin) &&
            exact(plugin, ['plugin', 'state', 'completed']) && nonempty(plugin.plugin) && choice(plugin.state, PACKAGE_PLUGIN_STAGE_STATES) &&
            actions(plugin.completed)) && new Set(value.plugins.map(plugin => plugin.plugin)).size === value.plugins.length;
}
function execution(value: unknown): boolean {
    return object(value) && exact(value, [
        'version', 'id', 'transaction_id', 'action', 'prefix', 'state', 'stage', 'started_at', 'updated_at', 'finished_at',
        'error', 'running', 'results', 'control', ...optional(value, ['integration_progress']),
    ]) && value.version === 1 && string(value.id) && /^execution-[0-9a-f-]{36}$/u.test(value.id) && nullable(value.transaction_id) &&
        choice(value.action, ['check', 'update', 'rollback', 'recover-package', 'restore-config']) &&
        string(value.prefix) && choice(value.state, ['running', 'complete', 'failed', 'interrupted']) &&
        ['stage', 'started_at', 'updated_at'].every(key => string(value[key])) && nullable(value.finished_at) && nullable(value.error) &&
        (value.running === null || typeof value.running === 'boolean') &&
        object(value.results) && exact(value.results, ['package', 'integration', 'configuration']) &&
        Object.values(value.results).every(result => result === null || typeof result === 'boolean') &&
        object(value.control) && exact(value.control, ['executable', 'args', 'config_dir']) &&
        string(value.control.executable) && string(value.control.config_dir) &&
        Array.isArray(value.control.args) && value.control.args.length === 1 && value.control.args.every(string) &&
        (!Object.hasOwn(value, 'integration_progress') || integrationProgress(value.integration_progress));
}
function cleanup(value:Record<string,unknown>):boolean {
    return exact(value,['version','revision','prefix','offset','total','uncertain','rows'])&&value.version===1&&string(value.revision)&&/^[a-f0-9]{64}$/u.test(value.revision)&&string(value.prefix)&&Number.isSafeInteger(value.offset)&&Number(value.offset)>=0&&Number.isSafeInteger(value.total)&&Number(value.total)>=0&&typeof value.uncertain==='boolean'&&Array.isArray(value.rows)&&value.rows.length<=16&&value.rows.every(row=>object(row)&&exact(row,['id','removable','reasons','version'])&&string(row.id)&&typeof row.removable==='boolean'&&strings(row.reasons)&&nullable(row.version));
}
export function isPackageResult(operation: string, value: unknown): boolean {
    if (!object(value) || value.version !== 1)
        return false;
    if(operation.startsWith('package_execute_'))return execution(value);
    if(operation.startsWith('package_cleanup_'))return cleanup(value);
    if (operation === 'package_status')
        return exact(value, ['version', ...optional(value, ['execution', 'installation']), 'backend_version', 'captured_at', 'revision', 'prefix', 'entry', 'config_dir', 'current', 'previous', 'channel', 'node_version', 'host', 'compatible', 'reasons', 'pending', 'history', 'offset', 'total']) &&
            (value.execution===undefined||value.execution===null||execution(value.execution))&&
            (!Object.hasOwn(value, 'installation') || installation(value.installation)) &&
            ['backend_version', 'captured_at', 'config_dir', 'node_version'].every(key => string(value[key])) && digest(value.revision) &&
            ['prefix', 'entry', 'current', 'previous', 'host'].every(key => nullable(value[key])) && channel(value.channel) && typeof value.compatible === 'boolean' && strings(value.reasons) &&
            (value.pending === null || history(value.pending)) && Array.isArray(value.history) && value.history.length <= 16 && value.history.every(history) &&
            Number.isSafeInteger(value.offset) && Number(value.offset) >= 0 && Number.isSafeInteger(value.total) && Number(value.total) >= 0;
    return exact(value, ['version', 'id', 'owner', 'state', 'started_at', 'finished_at', 'request', 'review', 'error']) &&
        ['id', 'owner', 'started_at'].every(key => string(value[key])) && ['running', 'complete', 'failed', 'cancelled'].includes(String(value.state)) &&
        nullable(value.finished_at) && nullable(value.error) && isPackageRequest(value.request) && (value.review === null || review(value.review));
}
