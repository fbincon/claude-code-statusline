import { readJson } from '../json-read.js';
import { integer, isLosslessNumber, scalarCompare } from '../json.js';
import { ConfigError, fail, object, isSchema } from './validation.js';
import { editorsEnabledByDefault } from '../release.js';
import { FILE_RULES } from './file-rules.js';
export const RUNTIME_FILENAME = FILE_RULES.collection.path;
export const NATIVE_FILENAME = FILE_RULES['native-editor'].path;
export const FEATURE_FILENAME = FILE_RULES['external-editor'].path;
export const INSTALLATION_PREFERENCE_KINDS = ['external-editor', 'native-editor', 'collection'] as const;
export type InstallationPreferenceKind = typeof INSTALLATION_PREFERENCE_KINDS[number];
export const INSTALLATION_PREFERENCE_SCHEMAS = {
    'external-editor': [1], 'native-editor': [1], collection: [1, 2],
} as const satisfies Record<InstallationPreferenceKind, readonly number[]>;
export interface RuntimePreferences {
    schema_version: 2;
    native_timing: boolean;
    live_metrics: boolean;
}
export interface InstallationPreferenceValues {
    'external-editor': boolean;
    'native-editor': boolean;
    collection: RuntimePreferences;
}
type ReadablePreference<T> = { state: 'current' | 'legacy'; schema: number; value: T };
type FuturePreference = { state: 'future'; schema: string; error: ConfigError };
export type InstallationPreferenceDocument<T> = ReadablePreference<T> | FuturePreference | { state: 'damaged'; error: ConfigError };

export const DEFAULT_RUNTIME: RuntimePreferences = { schema_version: 2, native_timing: false, live_metrics: false };
export const enabledByDefault = editorsEnabledByDefault;
function detail(error: unknown): unknown { return error instanceof ConfigError ? error : error instanceof Error ? error.message : String(error); }
function futureSchema(value: unknown, current: number): string | null {
    try {
        const schema = integer(value);
        return schema > BigInt(current) ? String(schema) : null;
    } catch { return null; }
}
function runtimeError(error: unknown): ConfigError {
    return new ConfigError('errors.runtime.invalid', { FILENAME: RUNTIME_FILENAME, error: detail(error) });
}
function nativeError(error: unknown): ConfigError {
    return new ConfigError('errors.native.invalid', { FILENAME: NATIVE_FILENAME, exc: detail(error) });
}
function readRuntime(raw: string): ReadablePreference<RuntimePreferences> | FuturePreference {
    const [legacy, current] = INSTALLATION_PREFERENCE_SCHEMAS.collection;
    const invalidFields = 'errors.runtime.expected_schema_version_2_native_timing_and';
    try {
        const value = readJson(raw, { duplicate() { return fail('errors.runtime.duplicate_runtime_preference_field'); } });
        if (!object(value))
            fail('errors.runtime.expected_runtime_preference_schema_1_or_2');
        let schema: bigint;
        try {
            schema = integer(value.schema_version);
        }
        catch {
            fail('errors.runtime.expected_runtime_preference_schema_1_or_2');
        }
        if (schema > BigInt(current))
            return { state: 'future', schema: String(schema), error: runtimeError(new ConfigError(invalidFields)) };
        if (schema === BigInt(legacy) && Object.keys(value).length === 2 && Object.hasOwn(value, 'live_metrics')) {
            if (typeof value.live_metrics !== 'boolean')
                fail('errors.runtime.live_metrics_must_be_a_boolean');
            return { state: 'legacy', schema: legacy, value: { schema_version: current, native_timing: value.live_metrics, live_metrics: value.live_metrics } };
        }
        if (schema !== BigInt(current) || Object.keys(value).length !== 3 || !Object.hasOwn(value, 'native_timing') || !Object.hasOwn(value, 'live_metrics'))
            fail(invalidFields);
        if (typeof value.native_timing !== 'boolean' || typeof value.live_metrics !== 'boolean')
            fail('errors.runtime.runtime_preferences_must_be_booleans');
        return { state: 'current', schema: current, value: { schema_version: current, native_timing: value.native_timing, live_metrics: value.live_metrics } };
    }
    catch (error) {
        throw runtimeError(error);
    }
}
function readNative(raw: string): ReadablePreference<boolean> | FuturePreference {
    const [current] = INSTALLATION_PREFERENCE_SCHEMAS['native-editor'];
    const invalidFields = 'errors.native.expected_schema_version_1_and_a_native';
    try {
        const value = readJson(raw, { duplicate() { return fail('errors.native.duplicate_native_preference_field'); } });
        if (!object(value)) fail(invalidFields);
        const schema = futureSchema(value.schema_version, current);
        if (schema !== null) return { state: 'future', schema, error: nativeError(new ConfigError(invalidFields)) };
        if (Object.keys(value).length !== 2 || !isSchema(value.schema_version, current) || typeof value.native_editor !== 'boolean')
            fail(invalidFields);
        return { state: 'current', schema: current, value: value.native_editor };
    }
    catch (error) {
        throw nativeError(error);
    }
}
function readFeature(raw: string, label: string = FEATURE_FILENAME): ReadablePreference<boolean> | FuturePreference {
    let value: unknown;
    try {
        value = readJson(raw, { duplicate(field) { return fail('errors.features.duplicate_field', { field }); } });
    }
    catch (error) {
        return fail('errors.features.invalid_json_in', { label, exc: detail(error) });
    }
    if (!object(value))
        fail('errors.features.must_contain_a_json_object', { label });
    const [current] = INSTALLATION_PREFERENCE_SCHEMAS['external-editor'];
    const schema = futureSchema(value.schema_version, current);
    if (schema !== null) return { state: 'future', schema, error: new ConfigError('errors.features.unsupported_feature_configuration_schema_in', { label, schema }) };
    const expected = ['schema_version', 'experimental_slash_tui'];
    const missing = expected.filter(key => !Object.hasOwn(value, key)).sort(scalarCompare), unknown = Object.keys(value).filter(key => !expected.includes(key)).sort(scalarCompare);
    if (missing.length || unknown.length)
        fail('errors.features.invalid_feature_configuration_in', { label, value1: [...(missing.length ? ['missing fields: ' + missing.join(', ')] : []), ...(unknown.length ? ['unknown fields: ' + unknown.join(', ')] : [])].join('; ') });
    if (!isSchema(value.schema_version, current)) {
        const schema = value.schema_version;
        const repr = schema === true ? 'True' : schema === false ? 'False' : schema === null ? 'None' : typeof schema === 'string' ? "'" + schema.replaceAll("'", "\\'") + "'" : isLosslessNumber(schema) ? schema.value : String(schema);
        fail('errors.features.unsupported_feature_configuration_schema_in', { label, schema: repr });
    }
    if (typeof value.experimental_slash_tui !== 'boolean')
        fail('errors.features.experimental_slash_tui_in_must_be_a', { label });
    return { state: 'current', schema: current, value: value.experimental_slash_tui };
}
const preferenceReaders: {
    [K in InstallationPreferenceKind]: (raw: string, label?: string) => ReadablePreference<InstallationPreferenceValues[K]> | FuturePreference;
} = { 'external-editor': readFeature, 'native-editor': readNative, collection: readRuntime };

/** Identify newer versions before checking the fields of older versions. */
export function classifyInstallationPreference<K extends InstallationPreferenceKind>(kind: K, raw: string, label?: string): InstallationPreferenceDocument<InstallationPreferenceValues[K]> {
    try { return preferenceReaders[kind](raw, label); }
    catch (error) {
        if (!(error instanceof ConfigError)) throw error;
        return { state: 'damaged', error };
    }
}

function parsed<T>(document: ReadablePreference<T> | FuturePreference): T {
    if (document.state === 'future') throw document.error;
    return document.value;
}
export const parseRuntime = (raw: string): RuntimePreferences => parsed(readRuntime(raw));
export const parseNative = (raw: string): boolean => parsed(readNative(raw));
export const parseFeature = (raw: string, label: string = FEATURE_FILENAME): boolean => parsed(readFeature(raw, label));

/** The legacy live-metrics switch sets both modes unless timing is explicit. */
export function selectedRuntimePreferences(base: RuntimePreferences, liveMetrics?: boolean, nativeTiming?: boolean): RuntimePreferences {
    return { ...base, native_timing: nativeTiming ?? liveMetrics ?? base.native_timing, live_metrics: liveMetrics ?? base.live_metrics };
}
