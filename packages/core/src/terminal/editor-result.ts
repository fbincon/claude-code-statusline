/** Process exit outcomes for the external editor and its launcher. */
export const EDITOR_OUTCOME_MESSAGES = {
    updated: 'ui.session.status_line_configuration_updated',
    'already-current': 'ui.session.status_line_configuration_already_current',
    cancelled: 'ui.session.external_editor_closed',
    interrupted: 'ui.session.external_editor_interrupted',
    'timed-out': 'ui.session.external_editor_timed_out',
    error: 'ui.session.cannot_initialize_terminal_for_configure',
} as const;
export const EDITOR_SAVE_UNCONFIRMED = 'ui.session.external_editor_save_unconfirmed';

export type EditorOutcomeKind = keyof typeof EDITOR_OUTCOME_MESSAGES;
export interface EditorOutcome {
    outcome: EditorOutcomeKind;
    exit_code: number;
    message: string;
    save_unconfirmed?: true;
}

export function isEditorOutcome(value: unknown): value is EditorOutcomeKind {
    return typeof value === 'string' && Object.hasOwn(EDITOR_OUTCOME_MESSAGES, value);
}

export function isConfirmedEditorSave(kind: EditorOutcomeKind): kind is 'updated' | 'already-current' {
    return kind === 'updated' || kind === 'already-current';
}
