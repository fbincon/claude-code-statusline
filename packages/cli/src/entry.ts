import { readFileSync } from 'node:fs';

// Keep the Windows host's short client independent of general command parsing.
// Read the machine pipe in blocking mode before any terminal initialization.
if (process.platform === 'win32' && process.arch === 'x64' && process.argv.length === 3 && process.argv[2] === 'render' &&
    process.env.CLAUDECODE === '1' && process.env.CLAUDE_STATUSLINE_RENDER_WORKER !== '0') {
    const input = readFileSync(0);
    const { windowsMain } = await import('./rendering/windows-main.js');
    await windowsMain(input, text => { process.stdout.write(text); });
} else {
    const { main } = await import('./main.js');
    process.exitCode = await main();
}
