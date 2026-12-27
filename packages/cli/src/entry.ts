import { readFileSync } from 'node:fs';

// Exact host callbacks need neither the general parser nor terminal streams.
// Flags and agent-row subcommands still go through main().
const command = process.argv.length === 3 ? process.argv[2] : undefined;
if (command === 'render' || command === 'render-subagents') {
    const read = () => readFileSync(0);
    if (command === 'render' && process.platform === 'win32' && process.arch === 'x64' &&
        process.env.CLAUDECODE === '1' && process.env.CLAUDE_STATUSLINE_RENDER_WORKER !== '0') {
        const input = read();
        const { windowsMain } = await import('./rendering/windows-main.js');
        await windowsMain(input, text => { process.stdout.write(text); });
    } else {
        const { render } = await import('./rendering/command.js');
        process.stdout.write(await render(read, {}, command === 'render-subagents'));
    }
} else {
    const { main } = await import('./main.js');
    process.exitCode = await main();
}
