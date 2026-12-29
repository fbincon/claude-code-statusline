import { build } from 'esbuild';
import { basename, join, resolve } from 'node:path';
import { writeFileSync } from 'node:fs';

type Collector = 'git-display-worker' | 'usage-replay-worker';
type Command = 'rendering' | 'runtime' | 'source-lifecycle' | 'windows-main' | Collector;

const entryPaths: Record<Command, string> = {
    rendering: 'rendering/command.js',
    runtime: 'runtime/command.js',
    'source-lifecycle': 'sources/lifecycle.js',
    'windows-main': 'rendering/windows-main.js',
    'git-display-worker': 'runtime/git-display-worker.js',
    'usage-replay-worker': 'runtime/usage-replay-worker.js',
};

type Workspace = 'core' | 'cli' | 'platform';
const separateByCommand: Record<Command, Partial<Record<Workspace, readonly string[]>>> = {
    // The Windows render thread selects an isolated addon for the entire process.
    rendering: { platform: ['native'] },
    // Do not parse the complete renderer when a warm instance is ready.
    'windows-main': { cli: ['rendering/command'], platform: ['native'] },
    'git-display-worker': { platform: ['native'] },
    'usage-replay-worker': { platform: ['native'] },
    runtime: {
        // The protocol and lazy handlers must recognize the same ConfigError.
        core: ['config/validation', 'i18n/messages'],
        // Optional Mod evidence and automatic workers stay separate from the observation bundle.
        cli: ['sources/lifecycle', 'config/preferences', 'config/storage', 'errors', 'integration/plugin-evidence'],
        // Native type declarations, handles and file locks are process-wide.
        platform: ['clocks', 'darwin-process', 'files', 'native'],
    },
    'source-lifecycle': {
        core: ['config/validation', 'i18n/messages'],
        // The source supervisor resolves executable siblings from its installed URL.
        platform: ['clocks', 'darwin-process', 'files', 'native', 'source-process'],
    },
};

/** Reduce per-callback module resolution in installed packages. Only emitted
 * application modules belong here. Node, Koffi and lossless-json stay external,
 * and the computed import for the selected language stays lazy. */
async function bundleCommand(root: string, target: string, command: Command): Promise<void> {
    const entry = 'packages/cli/dist/src/' + entryPaths[command];
    // The package comparison checks release identity and theme values in
    // their canonical modules. Never copy those values into executable code.
    const separate = new Map<string, string>();
    const add = (workspace: Workspace, modules: readonly string[]) => {
        for (const name of modules)
            separate.set(resolve(root, 'packages', workspace, 'dist/src', name + '.js'), '@fbincon/statusline-' + workspace + '/' + name);
    };
    add('core', ['release', 'editor/themes']);
    for (const workspace of ['core', 'cli', 'platform'] as const)
        add(workspace, separateByCommand[command][workspace] ?? []);
    const result = await build({
        absWorkingDir: root, entryPoints: [entry], outfile: entry,
        bundle: true, write: false, metafile: true, platform: 'node', target: 'node22',
        format: 'esm', charset: 'utf8', external: ['koffi', 'lossless-json', ...separate.values()],
        plugins: [{
            name: 'separate-command-dependencies',
            setup(builder) {
                builder.onResolve({ filter: /^\.{1,2}\// }, args => {
                    const path = separate.get(resolve(args.resolveDir, args.path));
                    return path ? { path, external: true } : undefined;
                });
            },
        }],
        sourcemap: 'linked', sourcesContent: false,
    });
    for (const input of Object.keys(result.metafile.inputs)) {
        if (!/^packages\/(?:cli|core|platform)\/dist\/src\/.*\.js$/u.test(input) ||
            separate.has(resolve(root, input)) || input.includes('/i18n/generated-locales.js') || input.includes('/i18n/statusline/') ||
            (command === 'runtime' || command.endsWith('-worker')) && /\/(?:i18n\/|(?:config|contracts)\/(?:catalog|catalog-data|generated-catalog)\.js$)/u.test(input))
            throw new Error('Unexpected ' + command + ' bundle dependency: ' + input);
    }
    for (const file of result.outputFiles)
        writeFileSync(join(target, basename(file.path)), file.contents);
}

export function bundleRenderCommand(root: string, target: string): Promise<void> {
    return bundleCommand(root, target, 'rendering');
}

export function bundleRuntimeCommand(root: string, target: string): Promise<void> {
    return bundleCommand(root, target, 'runtime');
}

/** Keep the lazy entry beside its original modules so its worker URL stays relative to the installation. */
export function bundleSourceLifecycle(root: string, target: string): Promise<void> {
    return bundleCommand(root, target, 'source-lifecycle');
}

export async function bundleCollectors(root: string, target: string): Promise<void> {
    await bundleCommand(root, target, 'git-display-worker');
    await bundleCommand(root, target, 'usage-replay-worker');
}

export function bundleWindowsClient(root: string, target: string): Promise<void> {
    return bundleCommand(root, target, 'windows-main');
}
