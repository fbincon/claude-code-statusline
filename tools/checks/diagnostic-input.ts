/** A diagnostic worker only needs the verified package, not the entire source archive. */
import assert from 'node:assert/strict';
import { appendFileSync, copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { prepareHistorical, historicalFilename } from '../acceptance/historical-inputs.js';
import { verifyCandidate } from '../build/verify.js';

export function packageInput(directory: string, commit: string) {
    assert.match(commit, /^[a-f0-9]{40}$/u);
    const manifest = JSON.parse(readFileSync(join(directory, 'build-manifest.json'), 'utf8'));
    assert.equal(manifest.commit, commit);
    assert.equal(manifest.byte_identical, true);
    const filename: string = manifest.candidate.file;
    assert.match(filename, /^fbincon-claude-code-statusline-[0-9a-zA-Z.-]+\.tgz$/u);
    const artifact = join(directory, filename);
    const candidate = verifyCandidate(artifact, commit);
    assert.equal(candidate.sha256, manifest.candidate.sha256);
    return { filename, artifact, commit, sha256: candidate.sha256 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const [source, destination, sha, depth] = process.argv.slice(2);
    assert(source && destination && sha && depth);
    assert(['none', 'short', 'full'].includes(depth));
    const input = packageInput(source, sha);
    mkdirSync(destination);
    const names = [input.filename, 'SHA256SUMS', 'build-manifest.json'];
    for (const name of names) copyFileSync(join(source, name), join(destination, name));

    if (depth !== 'none') {
        const directory = join(process.env.RUNNER_TEMP!, 'historical');
        mkdirSync(directory);
        const versions = depth === 'short' ? ['3.8.0'] as const : ['3.7.0', '3.8.0'] as const;
        for (const version of versions)
            await prepareHistorical(version, join(directory, historicalFilename(version)));
    }
    appendFileSync(process.env.GITHUB_OUTPUT!, 'filename=' + input.filename + '\nsha256=' + input.sha256 + '\n');
}
