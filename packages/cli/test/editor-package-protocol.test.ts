import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PROTOCOL_VERSION, type PackageExecution, type PackageReviewJob, type PackageStatus } from '@fbincon/statusline-core/contracts/ui';
import { isPackageResult } from '@fbincon/statusline-core/editor/package-validation';
import { privateDirectory } from '@fbincon/statusline-platform/files';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { ConfigurationService } from '../src/config/service.js';
import { ConfigurationProtocol } from '../src/ui/protocol.js';
import { reviewFolder, writeReviewRecord } from '../src/management/review-jobs.js';
import { executionFolder, writeExecution } from '../src/management/execution.js';

function fixture(t: TestContext) {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'statusline-editor-package-')));
    t.after(() => removeTree(root));
    const configDir = join(root, 'Claude 配置 &'), prefix = join(root, 'non-default prefix');
    mkdirSync(configDir, { mode: 0o700 });
    const settings = join(configDir, 'settings.json'), before = '{"env":{"KEEP":"yes"}}\n';
    writeFileSync(settings, before, { mode: 0o600 });
    const origin = join(root, 'statusline.js');
    const service = new ConfigurationService({
        configDir, launch: { executable: process.execPath, args: [origin] }, hostVersion: () => [2, 1, 358],
    });
    const protocol = new ConfigurationProtocol(service);
    const call = (operation: string, payload: unknown) => {
        const { status, response } = protocol.handle(JSON.stringify({ protocol_version: PROTOCOL_VERSION, operation, payload }),
            error => assert.fail(String(error)));
        return { status, response: response as { result?: unknown; error?: { code: string } } };
    };
    const read = <T>(operation: string, payload: unknown): T => {
        const reply = call(operation, payload);
        assert.equal(reply.status, 0, JSON.stringify(reply.response));
        assert('result' in reply.response);
        assert(isPackageResult(operation, reply.response.result));
        return reply.response.result as T;
    };
    return { root, configDir, prefix, settings, before, origin, call, read };
}

test('installation details are negotiated without changing the original stdout contract or creating artifacts', t => {
    const f = fixture(t);
    const payload = { prefix: f.prefix, offset: 0 };
    const basic = f.read<PackageStatus>('package_status', payload);
    const detailed = f.read<PackageStatus>('package_status', { ...payload, installation_details: true });
    assert(!Object.hasOwn(basic, 'installation'));
    assert.equal(detailed.revision, basic.revision);
    assert.equal(detailed.config_dir, f.configDir);
    assert(detailed.installation?.locations.some(location => location.source === 'explicit' &&
        location.state === 'empty' && location.prefix === f.prefix));
    for (const extra of [{ installation_details: false }, { installation_details: true, unknown: 1 }]) {
        const reply = f.call('package_status', { ...payload, ...extra });
        assert(reply.response.error && ['arguments', 'invalid_request'].includes(reply.response.error.code));
    }
    assert.deepEqual(readdirSync(f.configDir), ['settings.json']);
    assert.deepEqual(readdirSync(f.root), ['Claude 配置 &']);
    assert.equal(readFileSync(f.settings, 'utf8'), f.before);
});

test('legacy review readers receive a compatible shape and cannot confirm a same-version replacement', t => {
    const f = fixture(t);
    const status = f.read<PackageStatus>('package_status', { prefix: f.prefix, offset: 0, installation_details: true });
    const owner = 'viewer-review-fixture';
    for (const detailed of [false, true]) {
        const id = 'review-' + randomUUID();
        const folder = reviewFolder(id);
        privateDirectory(folder);
        t.after(() => removeTree(folder));
        const job: PackageReviewJob = {
            version: 1, id, owner, state: 'complete', started_at: status.captured_at, finished_at: status.captured_at, error: null,
            request: {
                action: 'update', prefix: f.prefix, expected_revision: status.revision, target: '3.18.0',
                channel: null, backup_id: null, expected_integrity: null, ...(detailed ? { installation_details: true } : {}),
            },
            review: {
                action: 'update', current: '3.18.0', target: '3.18.0', prefix: f.prefix, entry: null, config_dir: f.configDir,
                channel: null, registry: 'https://registry.npmjs.org/', integrity: null, node_engine: null, host: status.host,
                artifact_verified: true, compatible: true, reasons: [], configuration_conflicts: [], backup_id: null, files: [],
                target_build: { state: 'conflict', inventory_sha256: 'c'.repeat(64) }, unchanged: false, replace_build: true,
            },
        };
        writeReviewRecord({ job, configDir: f.configDir, origin: f.origin, pid: null, token: null });
        const review = f.read<PackageReviewJob>('package_review_status', { id, owner }).review;
        assert(review);
        if (detailed) {
            assert.equal(review.replace_build, true);
            assert.equal(review.target_build?.inventory_sha256, 'c'.repeat(64));
        } else {
            assert(!Object.hasOwn(review, 'replace_build'));
            assert(!Object.hasOwn(review, 'target_build'));
            assert.equal(review.compatible, false);
            assert(review.reasons.includes('identity'));
        }
        // A previous client cannot consent by forging the new field. A current client needs to send it explicitly.
        const denied = f.call('package_execute_start', { id, owner, ...(!detailed ? { confirm_replace_build: true } : {}) });
        assert.equal(denied.response.error?.code, 'conflict');
    }
    assert.deepEqual(readdirSync(f.configDir), ['settings.json']);
    assert.equal(readFileSync(f.settings, 'utf8'), f.before);
});

test('partial integration results can be read through the retained controller while the original view stays valid', t => {
    const f = fixture(t);
    const id = 'execution-' + randomUUID();
    const folder = executionFolder(f.configDir, id);
    privateDirectory(folder);
    const at = new Date().toISOString();
    const request = {
        action: 'update', prefix: f.prefix, expected_revision: 'a'.repeat(64), target: '3.18.0',
        channel: null, backup_id: null, expected_integrity: null,
    } as const;
    const execution: PackageExecution = {
        version: 1, id, transaction_id: null, action: 'update', prefix: f.prefix, state: 'failed', stage: 'integrating',
        started_at: at, updated_at: at, finished_at: at, error: 'integration_failed', running: null,
        results: { package: true, integration: false, configuration: null },
        control: { executable: process.execPath, args: [join(folder, 'runner', 'bin', 'claude-statusline.js')], config_dir: f.configDir },
        integration_progress: {
            files: [join(f.configDir, 'skills', 'statusline-config', 'SKILL.md')],
            backups: [join(f.configDir, 'backups', 'statusline', 'cli-install')],
            plugins: [{ plugin: 'statusline-native@claude-statusline-local', state: 'blocked', completed: ['stage-resources', 'validate'] }],
        },
    };
    writeExecution({
        schema_version: 1, owner: 'viewer-execution-fixture', configDir: f.configDir, origin: f.origin, pid: null, token: null,
        request, value: execution,
        review: {
            action: 'update', current: '3.17.0', target: request.target, prefix: f.prefix, entry: null, config_dir: f.configDir,
            channel: null, registry: null, integrity: null, node_engine: null, host: null, artifact_verified: true,
            compatible: true, reasons: [], configuration_conflicts: [], backup_id: null, files: [],
        },
    });
    const basic = f.read<PackageExecution>('package_execute_status', { id });
    const detailed = f.read<PackageExecution>('package_execute_status', { id, installation_details: true });
    assert(!Object.hasOwn(basic, 'integration_progress'));
    assert.equal(basic.error, 'integration_failed');
    assert.deepEqual(detailed.integration_progress, execution.integration_progress);
    assert.equal(readFileSync(f.settings, 'utf8'), f.before);
});
