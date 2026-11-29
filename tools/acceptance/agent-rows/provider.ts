import { createServer, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

export interface ProbeAgent { prompt: string; label: string }
export const AGENTS = [
    { prompt: 'ROW_PROBE_ALPHA', label: '核验甲' },
    { prompt: 'ROW_PROBE_BETA', label: '核验乙' },
] as const;
export const REFRESH_AGENTS: readonly ProbeAgent[] = [
    ...AGENTS,
    { prompt: 'ROW_PROBE_CHARLIE', label: '核验丙' },
    { prompt: 'ROW_PROBE_DELTA', label: '核验丁' },
    { prompt: 'ROW_PROBE_ECHO', label: '核验戊' },
];

interface ProviderOptions {
    agents?: readonly ProbeAgent[];
    readFixture?: string;
    natural?: boolean;
    batch?: (pid: number, startedAt: number, input: string, update: () => boolean) => Promise<string>;
}

/** Keep fixture subagents alive and serve only the local acceptance workload. */
export async function openProvider(options: ProviderOptions = {}) {
    const agents: readonly ProbeAgent[] = options.agents ?? AGENTS;
    const held = new Map<ServerResponse, { prompt: string; useRead: () => boolean }>();
    const rounds = new Map<string, number>();
    const received = new Set<string>();
    const requests: string[] = [];
    let sequence = 0, allConnectedAt: number | undefined;
    const server = createServer(async (request, response) => {
        try {
            const path = new URL(request.url ?? '/', 'http://localhost').pathname;
            if (request.method !== 'POST') { response.writeHead(404).end(); return; }
            if (path === '/v1/messages/count_tokens') {
                response.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":1024}'); return;
            }
            if (path !== '/v1/messages' && (path !== '/fixture/batch' || !options.batch)) {
                response.writeHead(404).end(); return;
            }
            const chunks: Buffer[] = []; let size = 0;
            for await (const chunk of request) {
                const bytes = Buffer.from(chunk); size += bytes.length;
                if (size > 8 * 1024 * 1024) { response.writeHead(413).end(); return; }
                chunks.push(bytes);
            }
            const input = Buffer.concat(chunks).toString('utf8');
            if (path === '/fixture/batch' && options.batch) {
                const update = () => [...held.values()].find(row => row.prompt === agents[0]?.prompt)?.useRead() ?? false;
                const stdout = await options.batch(Number(request.headers['x-fixture-pid']),
                    Number(request.headers['x-fixture-started-at']), input, update);
                response.writeHead(200, { 'content-type': 'application/json' }).end(stdout);
                return;
            }
            const body = JSON.parse(input);
            const messages = JSON.stringify(body.messages ?? []);
            const agent = agents.find(item => messages.includes(item.prompt));
            requests.push(agent?.prompt ?? 'auxiliary');
            const round = agent ? (rounds.get(agent.prompt) ?? 0) + 1 : 0;
            if (agent) {
                received.add(agent.prompt);
                rounds.set(agent.prompt, round);
                if (allConnectedAt === undefined && received.size === agents.length) allConnectedAt = performance.timeOrigin + performance.now();
            }
            const id = ++sequence;
            const message = { id: 'msg_fixture_' + id, type: 'message', role: 'assistant', model: body.model,
                content: [], stop_reason: null, stop_sequence: null,
                usage: { input_tokens: 1024 + (options.readFixture ? round * 512 : 0), output_tokens: 0 } };
            if (!body.stream) {
                response.writeHead(200, { 'content-type': 'application/json' })
                    .end(JSON.stringify({ ...message, content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn' }));
                return;
            }
            response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
            const emit = (type: string, value: Record<string, unknown>) =>
                response.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...value }) + '\n\n');
            emit('message_start', { message });
            emit('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
            const end = (reason: string, outputTokens: number) => {
                emit('message_delta', { delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: outputTokens } });
                emit('message_stop', {});
                response.end();
            };
            if (agent) {
                let timer: ReturnType<typeof setTimeout> | undefined;
                const readFixture = options.readFixture;
                const canRead = readFixture !== undefined && (body.tools ?? []).some((tool: { name: string }) => tool.name === 'Read');
                const useRead = () => {
                    if (!canRead || response.destroyed || response.writableEnded) return false;
                    emit('content_block_stop', { index: 0 });
                    emit('content_block_start', { index: 1, content_block: { type: 'tool_use', id: 'toolu_fixture_' + id, name: 'Read', input: {} } });
                    emit('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ file_path: readFixture }) } });
                    emit('content_block_stop', { index: 1 });
                    end('tool_use', 40 + round * 20);
                    return true;
                };
                held.set(response, { prompt: agent.prompt, useRead });
                if (options.natural) timer = setTimeout(useRead, 3000 + agents.indexOf(agent) * 170);
                response.on('close', () => { clearTimeout(timer); held.delete(response); });
            } else {
                emit('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'OK' } });
                emit('content_block_stop', { index: 0 });
                end('end_turn', 1);
            }
        } catch { response.destroy(); }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return {
        url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port, received, requests, rounds,
        get allConnectedAt() { return allConnectedAt; },
        async close() {
            for (const response of held.keys()) response.destroy();
            server.closeAllConnections();
            await new Promise<void>(resolve => server.close(() => resolve()));
        },
    };
}
