import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runtimeContext } from '@fbincon/statusline-cli/runtime/context';
import { TaskStore } from '@fbincon/statusline-cli/runtime/tasks/store';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { claimLayoutRoot } from '@fbincon/statusline-platform/layout';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { taskFixture } from '../task-fixture.js';

test('the PTY task fixture publishes evidence to the selected task store', t => {
    const root = mkdtempSync(join(tmpdir(), 'task fixture 中文 & '));
    t.after(() => { removeTree(root); assert(!existsSync(root)); });
    const legacy = join(root, 'legacy'), current = join(root, 'current'), external = join(root, 'runtime');
    const legacyTurns = join('statusline_runtime', 'turns');
    const currentTurns = join('claude-statusline', 'state', 'sessions', 'turns');
    const session = 'fixture-session';
    const file = sha256(session) + '.json';
    claimLayoutRoot(current, 'current');

    for (const [directory, environment, turns] of [
        [legacy, {}, join(legacy, legacyTurns)],
        [current, {}, join(current, currentTurns)],
        [current, { CLAUDE_STATUSLINE_RUNTIME_DIR: external }, join(external, 'turns')],
    ] as const) {
        const evidence = taskFixture(directory, session, environment);
        const store = new TaskStore(runtimeContext(directory, environment));
        assert.equal(evidence.path, join(turns, file));
        assert.deepEqual(readFileSync(evidence.path), evidence.bytes);
        if (process.platform !== 'win32') assert.equal(statSync(evidence.path).mode & 0o777, 0o600);
        assert.equal(store.state(session)?.prompt_id, 'captured-task');
        assert.equal(store.state(session)?.status, 'completed');
        evidence.advance();
        assert.equal(store.state(session)?.prompt_id, 'next-task');
    }

    assert(!existsSync(join(current, legacyTurns)), 'A current installation wrote to the legacy task store');
    assert(!existsSync(join(legacy, currentTurns)), 'A legacy installation wrote to the current task store');
});
