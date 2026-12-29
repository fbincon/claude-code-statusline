import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { runSourceProcess } from '@fbincon/statusline-platform/source-process';
import { openProvider } from '../../../acceptance/agent-rows/provider.js';
import { OFFICIAL_RESTART_MS } from '../../../acceptance/budgets.js';

const FIXTURE_KEY = 'local-test-key-for-installation-restart';

interface RestartEvidence {
    session_started: true;
    loopback_requests: number;
    reported_plugins: string[] | null;
}

/** Start a new official session with the selected root and an isolated loopback endpoint. */
export async function officialRestart(host: LaunchSpec, config: string, stage: string): Promise<RestartEvidence> {
    const session = randomUUID(), cwd = join(dirname(config), stage);
    mkdirSync(cwd, { mode: 0o700 });
    const onboarding = join(config, '.claude.json');
    let state: Record<string, any> = {};
    try { state = JSON.parse(readFileSync(onboarding, 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    writeFileSync(onboarding, JSON.stringify({
        ...state, hasCompletedOnboarding: true,
        customApiKeyResponses: { approved: [FIXTURE_KEY.slice(-20)], rejected: [] },
        projects: { ...state.projects, [cwd]: { hasTrustDialogAccepted: true } },
    }), { mode: 0o600 });
    const provider = await openProvider({ agents: [] });
    try {
        let stderr = '';
        const outcome = await runSourceProcess({
            executable: host.executable,
            args: [...host.args, '--print', '--verbose', '--output-format', 'stream-json',
                '--session-id', session, '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
                '--tools', ''],
            cwd, input: 'Reply with OK.\n', timeoutMs: OFFICIAL_RESTART_MS,
            environment: { ...process.env, CLAUDE_CONFIG_DIR: config, ANTHROPIC_API_KEY: FIXTURE_KEY,
                ANTHROPIC_BASE_URL: provider.url },
            captureStderr: value => { stderr = value; },
        });
        assert.equal(outcome.reason, 'completed', stdoutOnFailure(outcome.stdout, stderr));
        const events = outcome.stdout.trim().split(/\r?\n/u).map(line => JSON.parse(line));
        const init = events.find(event => event.type === 'system' && event.subtype === 'init');
        const result = events.findLast(event => event.type === 'result');
        assert.equal(init?.session_id, session, 'The host did not start the requested fresh session');
        assert.equal(result?.is_error, false, stdoutOnFailure(outcome.stdout, stderr));
        assert.equal(result?.result?.trim(), 'OK');
        assert(provider.requests.length > 0, 'The session did not use the loopback fixture');
        const reportedPlugins = Array.isArray(init.plugins) ? init.plugins
            .flatMap((plugin: { name?: unknown }) => typeof plugin?.name === 'string' ? [plugin.name] : []) : null;
        return { session_started: true, loopback_requests: provider.requests.length, reported_plugins: reportedPlugins };
    } finally {
        await provider.close();
    }
}

function stdoutOnFailure(stdout: string, stderr: string): string {
    return (stdout + stderr).slice(-4000);
}
