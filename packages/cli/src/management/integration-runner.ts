// This process loads only the target package's native adapter. Do not import
// the transaction runner's platform modules here (Windows cannot unload Koffi).
import * as fs from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { CONFIGURATION_LIMIT, FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { readLimitedInput } from '@fbincon/statusline-platform/input';
import { modFailureDetail } from '../integration/mod-diagnostic.js';
import type { InstallContext } from '../integration/model.js';
const [requestPath, receipt] = process.argv.slice(2);
const request = JSON.parse(fs.readFileSync(requestPath!, 'utf8'));
const load = (path: string) => import(pathToFileURL(join(request.root, 'node_modules/@fbincon/statusline-cli/dist/src', path + '.js')).href);
try {
    const [{ install, installContext }, { doctor }, { safeTarget }, model] = await Promise.all([load('integration/install'), load('integration/doctor'), load('integration/paths'), load('integration/model')]);
    const guard = () => {
        for (const [name, expected] of Object.entries(request.hashes)) {
            const path = join(request.configDir, name);
            safeTarget(request.configDir, path);
            let hash: string | null = null;
            try {
                const stat = fs.lstatSync(path);
                if (!stat.isFile() || stat.size > CONFIGURATION_LIMIT)
                    throw new Error('Invalid configuration file');
                const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
                try {
                    const opened = fs.fstatSync(fd);
                    if (!opened.isFile() || opened.size > CONFIGURATION_LIMIT)
                        throw new Error('Invalid configuration file');
                    const raw = readLimitedInput(CONFIGURATION_LIMIT, fd, opened.size);
                    if (raw.length > CONFIGURATION_LIMIT)
                        throw new Error('Configuration file is oversized');
                    hash = createHash('sha256').update(raw).digest('hex');
                } finally {
                    fs.closeSync(fd);
                }
            }
            catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                    throw error;
            }
            if (hash !== expected)
                throw new Error('Configuration changed after review');
        }
    };
    guard();
    const target: InstallContext = installContext(request.configDir, { executable: process.execPath, args: [request.entry] }, request.host);
    const bindingPath = join(request.configDir, FILE_RULES.binding.path);
    // An old installer checks the names in this field even during preview. Only
    // project the intent the current runner will remove before the real install.
    const io = request.dryRun && !model.AGENT_ROWS ? { ...target.io, read(path: string) {
        const raw = target.io.read(path);
        if (!raw || path !== bindingPath) return raw;
        const binding = JSON.parse(raw.toString('utf8'));
        if (!Array.isArray(binding.refresh_disabled) || !binding.refresh_disabled.includes('statusline-agent-rows')) return raw;
        binding.refresh_disabled = binding.refresh_disabled.filter((name: string) => name !== 'statusline-agent-rows');
        if (!binding.refresh_disabled.length) delete binding.refresh_disabled;
        return Buffer.from(JSON.stringify(binding));
    } } : target.io;
    const context: InstallContext = { ...target, io, host(spec) {
        const host = target.host(spec);
        if (spec.name !== 'statusline-native' && spec.name !== 'statusline-runtime') return host;
        const folder = join(target.configDir, spec.name, 'plugins', spec.name);
        // Older verified installers ask for directory-submission checks on the local bundle.
        return { listing: () => host.listing(), run(args, values, json) {
            const bundledValidation = args.length === 3 && args[0] === 'validate' && args[1] === '--strict' && args[2] === folder;
            return host.run(bundledValidation ? ['validate', folder] : args, values, json);
        } };
    } };
    const result = install(context, { dryRun: request.dryRun, initializeDisplay: false, beforeCommit: guard });
    const diagnostics = request.dryRun ? [] : doctor(context);
    const valid = !result.failed && !diagnostics.some((row: any) => row.level === 'ERROR');
    fs.writeFileSync(receipt!, JSON.stringify({ valid, detail: result.failed ? modFailureDetail(result.messages) : undefined }) + '\n', { mode: 0o600 });
    process.exitCode = valid ? 0 : 2;
}
catch {
    fs.writeFileSync(receipt!, JSON.stringify({ valid: false, error: 'integration_failed' }) + '\n', { mode: 0o600 });
    process.exitCode = 2;
}
