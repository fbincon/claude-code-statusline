/** Public source actions and their CLI syntax. The background worker is internal. */
export const SOURCE_ACTIONS = {
    list: { operands: 0, syntax: '[--json]' },
    add: { operands: 1, syntax: 'ID --file DEFINITION.json [--json]' },
    edit: { operands: 1, syntax: 'ID --file DEFINITION.json [--json]' },
    review: { operands: 1, syntax: 'ID [--json]' },
    enable: { operands: 1, syntax: 'ID --review REVISION [--json]' },
    disable: { operands: 1, syntax: 'ID [--json]' },
    remove: { operands: 1, syntax: 'ID [--json]' },
    bind: {
        operands: 1,
        syntax: 'ID --instance INSTANCE_ID [--scope main|subagent]\n    [--user | --profile NAME_OR_ID | --project PATH] [--json]',
    },
    unbind: { operands: 1, syntax: 'ID --binding BINDING_ID [--json]' },
    bindings: { operands: 0, syntax: '[--offset N] [--json]' },
    'cleanup-bindings': { operands: 1, syntax: 'BINDING_ID --review REVISION [--json]' },
    'release-draft': { operands: 1, syntax: 'OWNER [--json]' },
    refresh: { operands: 1, syntax: 'ID [--project PATH] [--session ID [--agent ID]] [--no-wait] [--json]' },
    status: { operands: 1, syntax: 'JOB_ID [--json]' },
    cancel: { operands: 1, syntax: 'JOB_ID [--json]' },
    diagnose: {
        operands: 1,
        syntax: 'ID [--offset N] [--json] [--redact]\n    [--project PATH] [--session ID [--agent ID]]',
    },
    'auto-on': { operands: 1, syntax: 'ID --review REVISION [--interval SECONDS] [--json]' },
    'auto-off': { operands: 1, syntax: 'ID [--json]' },
} as const satisfies Readonly<Record<string, { operands: 0 | 1; syntax: string }>>;

export function isSourceAction(value: string | undefined): value is keyof typeof SOURCE_ACTIONS {
    return value !== undefined && Object.hasOwn(SOURCE_ACTIONS, value);
}

// The parent CLI handles --config-dir before dispatching a source action.
export const SOURCE_VALUE_OPTIONS: readonly string[] = [
    '--file', '--review', '--project', '--session', '--agent', '--instance',
    '--scope', '--profile', '--binding', '--interval', '--offset',
];
export const SOURCE_SWITCHES: readonly string[] = ['--json', '--no-wait', '--user', '--redact'];
