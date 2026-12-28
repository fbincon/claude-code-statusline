import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import type { Sample } from '@fbincon/statusline-core/timing/sample';
import type { LocalizedText } from '@fbincon/statusline-core/i18n/messages';
import type { ObserveOperation } from '@fbincon/statusline-tui/session';
import type { RuntimeDirectories } from '../runtime/context.js';

const editorReads = ['profiles_read', 'preview', 'explain', 'diagnose_file', 'preset'] as const satisfies readonly ObserveOperation[];
export const isBackgroundEditorRead = (value: unknown): value is typeof editorReads[number] =>
    editorReads.some(operation => operation === value);

// Reads bound to a retained package use that package's control entry instead.
const localReads = ['task_details', 'read_ui_preferences', 'package_review_status', 'source_status',
    'source_inspect', 'sources_read', ...editorReads] as const satisfies readonly ObserveOperation[];
export type LocalRead = typeof localReads[number];
export const isLocalRead = (value: unknown): value is LocalRead => localReads.some(operation => operation === value);

// Profile revisions include the host-dependent subagent route. Explanations
// display the version alongside their sample. A completed package review needs
// a fresh version for its own revision check.
export const needsHostSnapshot = (operation: LocalRead): boolean => operation === 'profiles_read' || operation === 'explain';

export interface ObservationMessage {
    operation: LocalRead;
    payload: unknown;
    configDir: string;
    launch: LaunchSpec;
    hostVersion?: readonly number[] | null;
    taskRuntime?: Pick<RuntimeDirectories, 'runtimeRoot' | 'cacheRoot' | 'sessionsDir' | 'layout' | 'runtimeOverride'> & {
        now: number;
        sample: Sample;
    };
}
export interface VerifyControlMessage {
    operation: 'verify_retained_control';
    configDir: string;
    id: string;
    entry: string;
    executable: string;
}
export type ObservationReply = { result: unknown } | { hostProbe: LaunchSpec | null }
    | { error: { code: string; message: string; localization: LocalizedText | null } };
