import { existsSync, globSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';

export const TEST_INVENTORY_DIRECTORY = 'dist/typescript';
export const TEST_INVENTORY_FILE = `${TEST_INVENTORY_DIRECTORY}/test-inventory.json`;

export function productPath(value: unknown): value is string {
    return typeof value === 'string' && !/[\\:\0-\x1f\x7f]/u.test(value) &&
        value.split('/').every(part => part && !['.', '..', '.git', 'node_modules'].includes(part.toLowerCase()));
}

export function relativeProductPath(root: string, path: string): string {
    const name = relative(root, path).split(sep).join('/');
    if (!productPath(name)) throw new Error(`Expected a path inside the product checkout: ${path}`);
    return name;
}

/** Return the last component's metadata, rejecting redirection in any parent. */
export function productFileInfo(root: string, name: string) {
    if (!productPath(name)) throw new Error(`Invalid repository-relative product path: ${name}`);
    let path = root;
    for (const part of name.split('/')) {
        path = join(path, part);
        const info = lstatSync(path, { throwIfNoEntry: false });
        if (!info) return undefined;
        if (info.isSymbolicLink()) throw new Error(`Refusing to follow a symbolic link: ${relativeProductPath(root, path)}`);
        if (path === join(root, name)) return info;
        if (!info.isDirectory()) throw new Error(`Expected a directory in product path: ${relativeProductPath(root, path)}`);
    }
}

export function productWorkspaces(root: string): string[] {
    const manifest = join(root, 'package.json');
    if (!existsSync(manifest)) return [];
    const workspaces = JSON.parse(readFileSync(manifest, 'utf8')).workspaces;
    const patterns: unknown = Array.isArray(workspaces) ? workspaces : workspaces?.packages;
    if (patterns === undefined) return [];
    if (!Array.isArray(patterns) || !patterns.every(pattern => typeof pattern === 'string'))
        throw new Error('Expected a product workspace pattern list');
    const paths = new Set<string>();
    for (const pattern of patterns) {
        const excluded = pattern.startsWith('!');
        const name = excluded ? pattern.slice(1) : pattern;
        if (!productPath(name)) throw new Error(`Invalid product workspace pattern: ${pattern}`);
        for (const matched of globSync(name, { cwd: root, exclude: ['node_modules', '**/node_modules/**'] })) {
            const workspace = matched.split(sep).join('/');
            if (!productPath(workspace)) continue;
            if (excluded) paths.delete(workspace);
            else if (lstatSync(join(root, workspace), { throwIfNoEntry: false })?.isDirectory() &&
                lstatSync(join(root, workspace, 'package.json'), { throwIfNoEntry: false })?.isFile()) paths.add(workspace);
        }
    }
    return [...paths].sort();
}

export interface CompilerProject {
    config: string;
    command: ts.ParsedCommandLine;
}

export function compilerProjects(root: string): CompilerProject[] {
    const projects = new Map<string, CompilerProject>();
    const configuration = 'tsconfig.json';
    if (!productFileInfo(root, configuration)) return [];
    function visit(config: string) {
        if (projects.has(config)) return;
        if (!productFileInfo(root, config)?.isFile()) throw new Error(`Missing TypeScript project: ${config}`);
        const message = (diagnostic: ts.Diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
        const command = ts.getParsedCommandLineOfConfigFile(join(root, config), {}, {
            ...ts.sys, onUnRecoverableConfigFileDiagnostic: diagnostic => { throw new Error(message(diagnostic)); },
        });
        if (!command) throw new Error(`Cannot parse TypeScript project: ${config}`);
        if (command.errors.length) throw new Error([`Invalid TypeScript project ${config}`, ...command.errors.map(message)].join('\n'));
        projects.set(config, { config, command });
        for (const reference of command.projectReferences ?? [])
            visit(relativeProductPath(root, ts.resolveProjectReferencePath(reference)));
    }
    visit(configuration);
    return [...projects.values()];
}

function inOutput(name: string, outputs: readonly string[]) {
    return outputs.some(path => name === path || name.startsWith(path + '/'));
}

export function emittedFiles(command: ts.ParsedCommandLine, path: string): readonly string[] {
    if (command.options.noEmit) return [];
    const files = ts.getOutputFileNames(command, path, !ts.sys.useCaseSensitiveFileNames);
    return command.options.emitDeclarationOnly ? files.filter(name => /\.d\.[cm]?ts(?:\.map)?$/u.test(name)) : files;
}

export function expectedCompilerOutputs(root: string, projects: readonly CompilerProject[]): Set<string> {
    const files = new Set([TEST_INVENTORY_FILE]);
    for (const { command } of projects) {
        const buildInfo = ts.getTsBuildInfoEmitOutputFilePath(command.options);
        if (buildInfo) files.add(relativeProductPath(root, buildInfo));
        for (const source of command.fileNames) {
            for (const output of emittedFiles(command, source)) files.add(relativeProductPath(root, output));
        }
    }
    return files;
}

export function compilerLayout(directory: string) {
    const root = realpathSync(directory);
    const projects = compilerProjects(root);
    const declared = new Set([TEST_INVENTORY_DIRECTORY]);
    for (const { command: { options } } of projects) {
        if (!options.noEmit) {
            for (const path of [options.outDir, options.declarationDir]) {
                if (path) declared.add(relativeProductPath(root, path));
            }
        }
    }
    const outputs = [...declared].sort().filter(name => ![...declared].some(other => name.startsWith(other + '/')));
    const inputs = new Set(projects.flatMap(({ config, command }) => [config, ...command.fileNames.map(path => relativeProductPath(root, path))]));
    for (const output of outputs) {
        if (['archive', 'node_modules'].includes(output.split('/')[0]!) ||
            inOutput('package.json', [output]) || [...inputs].some(name => inOutput(name, [output])))
            throw new Error(`TypeScript output directory overlaps product inputs: ${output}`);
    }
    const buildFiles = new Set<string>();
    function addStandalone(path: string) {
        const name = relativeProductPath(root, path);
        if (!inOutput(name, outputs)) {
            if (inputs.has(name)) throw new Error(`TypeScript output overlaps a product input: ${name}`);
            buildFiles.add(name);
        }
    }
    for (const { command } of projects) {
        const { options } = command;
        const buildInfo = ts.getTsBuildInfoEmitOutputFilePath(options);
        if (buildInfo) addStandalone(buildInfo);
        if (options.noEmit) continue;
        if (options.outFile) addStandalone(options.outFile);
        if (!options.outDir) {
            for (const path of command.fileNames) {
                for (const output of emittedFiles(command, path)) addStandalone(output);
            }
        }
    }
    return { root, projects, outputs, buildFiles: [...buildFiles].sort() };
}
