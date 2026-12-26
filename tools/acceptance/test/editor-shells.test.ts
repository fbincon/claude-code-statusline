import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { findGitBash, gitBashPath } from '../editor-shells.js';

test('Windows shell acceptance locates non-default Git installations and ignores unrelated bash launchers', t => {
    const root = fs.mkdtempSync(join(tmpdir(), 'shell paths 中文 '));
    t.after(() => { removeTree(root); assert(!fs.existsSync(root)); });
    const file = (path: string) => {
        fs.mkdirSync(dirname(path), { recursive: true });
        fs.writeFileSync(path, '');
        return path;
    };
    const unrelated = join(root, 'System32'), installation = join(root, 'tools/Git');
    file(join(unrelated, 'bash.exe'));
    const bash = file(join(installation, 'bin/bash.exe'));
    const env = { ProgramFiles: join(root, 'Program Files'), PATH: unrelated };
    assert.equal(findGitBash(env), null);
    assert.throws(() => gitBashPath(env), /TS04_GIT_BASH/u);
    file(join(installation, 'cmd/git.exe'));
    env.PATH = join(installation, 'cmd');
    assert.equal(findGitBash(env), null);
    file(join(installation, 'usr/bin/cygpath.exe'));
    for (const dir of ['bin', 'cmd']) {
        const directory = join(installation, dir);
        file(join(directory, 'git.exe'));
        env.PATH = [unrelated, '', directory].join(delimiter);
        assert.equal(gitBashPath(env), bash);
    }
    const standard = file(join(env.ProgramFiles, 'Git/bin/bash.exe'));
    assert.equal(gitBashPath(env), standard);
    assert.equal(gitBashPath({ ...env, TS04_GIT_BASH: bash }), bash);
});
