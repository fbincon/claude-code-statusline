import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rolePath } from '@fbincon/statusline-cli/config/layout';
import { defaultItem } from '@fbincon/statusline-core/config/display';
import type { DiagnoseResult, Draft } from '@fbincon/statusline-core/contracts/ui';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { back, captureWhen, clear, down, end, enter, home, open, snapshot, up, type EditorJourney } from './terminal.js';

const first = 'DIAG-01', last = 'DIAG-06', input = 'audit-input.json', empty = 'audit-empty-agents.json';
const hidden = 'audit-hidden.json', mixed = 'audit-mixed.json';
const agentFiles = [empty, hidden, mixed] as const;

export function prepareDiagnosisJourney(draft: Draft, project: string): void {
    const instances = Array.from({ length: 6 }, (_, i) => ({ id: 'audit-diag-' + (i + 1), type_id: 'text', enabled: true,
        text: 'DIAG-0' + (i + 1), options: defaultItem() }));
    draft.display.instances = instances;
    draft.display.layout = { mode: 'explicit', rows: instances.map(({ id }) => [id]) };
    draft.display.subagents.enabled = true;
    draft.display.subagents.hide_completed = true;
    const finished = { id: 'archived-1', status: 'completed', name: 'finished-one' };
    const running = { id: 'live-3', status: 'running', name: 'running-now' };
    writeFileSync(join(project, input), '{"model":{"id":"audit-model"}}\n', { mode: 0o600 });
    writeFileSync(join(project, empty), '{"tasks":[]}\n', { mode: 0o600 });
    writeFileSync(join(project, hidden), JSON.stringify({ tasks: [finished, { ...finished, id: 'archived-2' }] }), { mode: 0o600 });
    writeFileSync(join(project, mixed), JSON.stringify({ tasks: [finished, running] }), { mode: 0o600 });
}

export async function diagnosisJourney(j: EditorJourney): Promise<void> {
    const tr = (key: string, params: Record<string, unknown> = {}) => t(key, j.language, params);
    const display = rolePath(j.config, 'display');
    const saved = snapshot(display), inputs = [input, ...agentFiles];
    const files = inputs.map(name => snapshot(join(j.project, name)));
    const writes = j.requestCount('apply');
    const sampleTitle = tr('preview.subject.draft') + ' · ' + tr('preview.scope.main');
    const sample = (text: string) => sectionOutput(text, sampleTitle);
    const output = (text: string) => sectionOutput(text, tr('diagnosis.output'));
    const reported = () => {
        const event = j.requests().findLast(row => row.operation === 'diagnose_file' && row.phase === 'complete' && row.status === 0);
        const result = event?.result as DiagnoseResult | undefined;
        assert(result && event?.payload, 'The installed backend completed the file diagnosis');
        assert.equal(result.width, event.payload.width);
        assert.equal(result.scope, event.payload.scope);
        return result;
    };
    const origin = tr('preview.evidence.input.supplied') + ' · ' + tr('preview.evidence.settings.draft');
    const readGeometry = async (name: string, report: DiagnoseResult, padding: number) => {
        const geometry = tr('preview.evidence.geometry', { width: report.width, padding });
        const remaining = new Set([origin, geometry]);
        for (let step = 0; step < 5; step++) {
            const screen = j.read();
            for (const label of remaining) if (screen.includes(label)) remaining.delete(label);
            if (!remaining.size) break;
            await j.key(down, 'read the diagnosis input, draft and geometry');
        }
        assert.deepEqual([...remaining], [], 'The report shows its input origin, draft, width and padding');
        j.frame(name);
        await j.key(home, 'return the diagnosis details to the beginning');
    };
    await j.until(text => {
        const width = j.requests().findLast(event => event.operation === 'preview' && event.phase === 'complete' &&
            event.status === 0)?.payload?.width;
        return typeof width === 'number' && text.includes(width + 'c ' + tr('preview.evidence.padding_short', { padding: 3 }));
    }, 'the sample heading shows its effective width and padding');
    j.frame('sample-geometry');
    if (j.external) j.resize(64, 18);
    await j.until(text => sample(text).includes(first), 'the sample starts at its first row');
    await j.key('\x0e', 'advance the sample output');
    await j.until(text => sample(text).includes('DIAG-02') && !sample(text).includes(first), 'the sample moved off its first row');
    await j.key('\x0c', 'open explicit file diagnosis');

    const run = () => open(j, tr('diagnosis.run'));
    const path = async (value: string, checkRejectedInput = false) => {
        await open(j, tr('diagnosis.path'));
        await j.key(clear, 'clear the prior file path');
        await j.key(value, 'enter ' + value);
        if (checkRejectedInput && j.external) {
            const reads = j.requestCount('diagnose_file');
            for (const [name, input, message] of [
                ['multiline', 'second\nline', tr('input.invalid')],
                ['oversize', 'x'.repeat(4097), tr('input.limit', { limit: 4096 })],
            ] as const) {
                await j.key('\x1b[200~' + input + '\x1b[201~', 'paste ' + name + ' path input');
                await captureWhen(j, 'diagnosis-rejected-' + name, value, message.slice(0, 22));
                assert.equal(j.requestCount('diagnose_file'), reads);
            }
        }
        await j.key(enter, 'accept file path');
    };
    const missing = 'missing-audit.json', failure = tr('diagnose.error.file', { value: '' }).trim();
    await path(missing, true);
    await run();
    await captureWhen(j, 'diagnosis-file-error', missing, failure);
    assert(!j.read().includes(tr('diagnosis.previous')), 'A first failure showed a previous successful report');
    await path(join(j.project, input));
    await run();
    await j.until(text => output(text).includes(first) && text.includes(tr('diagnosis.input_only')), 'diagnosis output is at the first real row');
    const main = reported();
    assert(main.scope === 'main' && main.source === join(j.project, input));
    await readGeometry('diagnosis-geometry', main, 3);
    j.frame('diagnosis-first-output');
    assert(!j.read().includes(failure));
    await j.key('\t', 'Tab focuses diagnostic output');
    await j.key(end, 'move the diagnostic output to its end');
    await j.until(text => output(text).includes(last), 'diagnosis output reaches the last row');
    j.frame('diagnosis-last-output');
    await j.key(up, 'one up key immediately moves off the last row');
    await j.until(text => output(text).includes('DIAG-05') && !output(text).includes(last), 'diagnostic output moves on first reverse key');
    j.frame('diagnosis-previous-output');

    await j.key(back, 'return to file diagnosis inputs');
    await open(j, tr('diagnosis.scope'));
    const callbackResults = [];
    for (const file of agentFiles) {
        const ids = file === empty ? [] : ['archived-1', file === hidden ? 'archived-2' : 'live-3'];
        const rows = file === mixed ? 1 : 0;
        const target = join(j.project, file);
        const reply = j.cli(['render-subagents'], readFileSync(target, 'utf8')).trimEnd();
        const records = reply ? reply.split('\n').map(line => JSON.parse(line) as { id: string; content: string }) : [];
        assert.deepEqual(records.map(record => record.id), ids);
        assert(records.filter(record => record.id.startsWith('archived')).every(record => record.content === ''));
        assert.equal(records.filter(record => record.content).length, rows);
        if (rows) assert(records[1]?.content.includes('running-now'));
        callbackResults.push({ file, records, visible_rows: rows });
        await path(target);
        await run();
        const count = tr('diagnosis.visible_rows', { rows, width: 'WIDTH' }).split('WIDTH')[0]!.trim();
        await j.until(text => text.includes(count) && output(text).includes(rows ? 'running-now' : tr('diagnosis.no_output')),
            file + ' displays the callback’s visible output count and content');
        j.frame(file === empty ? 'diagnosis-empty-output' : file === mixed ? 'diagnosis-mixed-output' : 'diagnosis-hidden-output');
        assert(!output(j.read()).includes(first));
        assert(!j.read().includes(failure));
        if (file === mixed) await readGeometry('diagnosis-agent-geometry', reported(), 0);
        await j.key(back, 'return to the diagnosed inputs');
    }
    await j.key(back, 'return to the retained editor');
    assert.deepEqual(snapshot(display), saved);
    assert.deepEqual(inputs.map(name => snapshot(join(j.project, name))), files);
    assert.equal(j.requestCount('apply'), writes);
    j.evidence('diagnostic-output', { cases: callbackResults, display_and_input_bytes_and_modes_unchanged: true, display_writes: 0,
        presentation: { input: 'supplied', settings: 'draft', width: main.width, main_padding: 3, subagent_padding: 0 } });
}

function sectionOutput(screen: string, heading: string): string {
    const rows = screen.split('\n');
    const header = rows.findLastIndex(line => line.includes(heading));
    if (header < 0) return '';
    const bottom = rows.findIndex((line, index) => index > header && /[╰└]─{2,}/u.test(line));
    return rows.slice(header + 1, bottom < 0 ? undefined : bottom).join('\n');
}
