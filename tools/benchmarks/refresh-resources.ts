import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join } from 'node:path';

/** Only the separate resource diagnostic preloads this module into product Node processes. */
const PRELOAD = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { isMainThread } = require('node:worker_threads');
if (isMainThread) {
    const root = process.env.STATUSLINE_REFRESH_TRACE;
    const id = randomUUID();
    const entry = path.basename(process.argv[1] || '');
    const roles = {
        'entry.js': 'client',
        'render-worker.js': 'renderer',
        'git-display-worker.js': 'git-worker',
        'usage-replay-worker.js': 'usage-worker',
    };
    const role = Object.hasOwn(roles, entry) ? roles[entry] : 'other';
    fs.writeFileSync(path.join(root, id + '.start.json'), JSON.stringify({ role }), { flag: 'wx' });
    process.once('exit', () => {
        const { userCPUTime, systemCPUTime, maxRSS } = process.resourceUsage();
        fs.writeFileSync(path.join(root, id + '.end.json'), JSON.stringify({ userCPUTime, systemCPUTime, maxRSS }), { flag: 'wx' });
    });
}
`;

export function resourceTrace(root: string, environment: NodeJS.ProcessEnv) {
    const trace = join(root, 'trace');
    fs.mkdirSync(trace);
    const loader = join(trace, 'observe.cjs');
    fs.writeFileSync(loader, PRELOAD);
    return {
        directory: trace,
        env: {
            ...environment, STATUSLINE_REFRESH_TRACE: trace,
            NODE_OPTIONS: '--require=' + JSON.stringify(loader.replaceAll('\\', '/')),
            GIT_TRACE2_EVENT: join(trace, 'git.jsonl').replaceAll('\\', '/'),
        },
    };
}

export function summarizeGitTrace(lines: string): { started: number; exited: number; exit_unobserved: number } {
    const started = new Set<string>(), exited = new Set<string>();
    for (const line of lines.trim().split('\n')) {
        if (!line) continue;
        const row = JSON.parse(line) as { event: unknown; sid: unknown };
        if (typeof row.sid !== 'string') continue;
        if (row.event === 'start') started.add(row.sid);
        if (row.event === 'exit') exited.add(row.sid);
    }
    const paired = [...started].filter(sid => exited.has(sid)).length;
    return { started: started.size, exited: paired, exit_unobserved: started.size - paired };
}

const roles = ['client', 'renderer', 'git-worker', 'usage-worker', 'other'] as const;
type Role = typeof roles[number];
interface NodeResources {
    started: number;
    exited: number;
    user_cpu_ms: number;
    system_cpu_ms: number;
    max_rss_bytes: number;
}

export function readTrace(directory: string) {
    const node = Object.fromEntries(roles.map(role => [role, {
        started: 0, exited: 0, user_cpu_ms: 0, system_cpu_ms: 0, max_rss_bytes: 0,
    }])) as Record<Role, NodeResources>;
    for (const name of fs.readdirSync(directory)) {
        if (!/^[a-f0-9-]{36}\.start\.json$/u.test(name)) continue;
        const { role } = JSON.parse(fs.readFileSync(join(directory, name), 'utf8')) as { role: Role };
        assert(roles.includes(role), 'Unknown traced process role');
        const value = node[role];
        value.started++;
        const end = join(directory, name.replace('.start.', '.end.'));
        if (!fs.existsSync(end)) continue;
        const read = { userCPUTime: NaN, systemCPUTime: NaN, maxRSS: NaN, ...JSON.parse(fs.readFileSync(end, 'utf8')) };
        assert([read.userCPUTime, read.systemCPUTime, read.maxRSS].every(n => Number.isSafeInteger(n) && n >= 0), 'Invalid traced process usage');
        value.exited++;
        value.user_cpu_ms += read.userCPUTime / 1000;
        value.system_cpu_ms += read.systemCPUTime / 1000;
        value.max_rss_bytes = Math.max(value.max_rss_bytes, read.maxRSS * 1024);
    }
    const path = join(directory, 'git.jsonl');
    const git = summarizeGitTrace(fs.existsSync(path) ? fs.readFileSync(path, 'utf8') : '');
    return {
        node,
        git,
        observed_processes_without_exit: git.exit_unobserved + Object.values(node).reduce((sum, x) => sum + x.started - x.exited, 0),
    };
}
