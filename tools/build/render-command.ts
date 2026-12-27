import { build } from 'esbuild';
import { basename, join, resolve } from 'node:path';
import { writeFileSync } from 'node:fs';

/** Reduce per-callback module resolution in installed packages. Only emitted
 * application modules belong here. Node, Koffi and lossless-json stay external,
 * and the computed import for the selected language stays lazy. */
export async function bundleRenderCommand(root: string, target: string): Promise<void> {
    const entry = 'packages/cli/dist/src/rendering/command.js';
    // The package comparison checks release identity and theme values in
    // their canonical modules. Never copy those values into executable code.
    const separate = new Map(['release', 'editor/themes'].map(name =>
        [resolve(root, 'packages/core/dist/src', name + '.js'), '@fbincon/statusline-core/' + name]));
    const result = await build({
        absWorkingDir: root, entryPoints: [entry], outfile: entry,
        bundle: true, write: false, metafile: true, platform: 'node', target: 'node22',
        format: 'esm', charset: 'utf8', external: ['koffi', 'lossless-json', ...separate.values()],
        plugins: [{
            name: 'separate-product-data',
            setup(builder) {
                builder.onResolve({ filter: /\/(?:release|themes)\.js$/ }, args => {
                    const path = separate.get(resolve(args.resolveDir, args.path));
                    return path ? { path, external: true } : undefined;
                });
            },
        }],
        sourcemap: 'linked', sourcesContent: false,
    });
    for (const input of Object.keys(result.metafile.inputs)) {
        if (!/^packages\/(?:cli|core|platform)\/dist\/src\/.*\.js$/u.test(input) ||
            separate.has(resolve(root, input)) || input.includes('/i18n/generated-locales.js') || input.includes('/i18n/statusline/'))
            throw new Error('Unexpected render bundle dependency: ' + input);
    }
    for (const file of result.outputFiles)
        writeFileSync(join(target, basename(file.path)), file.contents);
}
