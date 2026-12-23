import { expect, mock, test } from 'claude-code/testing';
import { setup, START, RUN, PANE, reply, keys, output, presentation, visibleText } from '../fixtures.ts';
import { PROTOCOL_VERSION } from '../../lib/generated-contracts.ts';
import type { SourceDefinition, SourceInspection, SourceJob, SourcesResult } from '../../lib/generated-contracts.ts';
import { wrapEditorLine } from '../../lib/editor/hints.ts';
import { ACTIVE_REFRESH_MS } from '../../lib/editor/refresh-policy.ts';
import { t, text } from '../../lib/i18n/index.ts';
import { contentColumns } from '../../ui/layout.ts';

const context = { project: null, session: null, agent: null, branch: null, head: null };
const local: SourceDefinition = {
  id: 'local', name: 'Local', kind: 'json', scope: { project: null, session: null, agent: null },
  ttl_seconds: 300, settings: { path: '/value.json', pointer: '/value', observed_at_pointer: '/observed_at', unit: '' },
  enabled: true, revision: 'r1',
};
const library: SourcesResult = {
  version: 2, automatic: [], revision: '1'.repeat(64), bindings: [{ id: 'binding', source_id: 'local' }], sources: [local],
};
const back = { key: 'g', ctrl: true } as const;
const open = { key: 'y', ctrl: true } as const;

for (const [language, columns, rows] of [['en', 32, 12], ['zh-CN', 72, 26]] as const) {
  test(`source conflict keeps typing and offers a read-only recovery at ${columns}x${rows} ${language}`, { timeoutMs: 20000 }, async ($, on) => {
    const f = setup(on);
    f.store.uiLanguage = language;
    f.store.shortcuts = { schema_version: 1, bindings: { 'reload-sources': 'J', 'save-source': 'Ctrl+B' },
      revision: '2'.repeat(64), warning: null };
    const changed: SourceDefinition = { ...local, revision: 'r2', settings: { ...local.settings, path: '/disk.json', unit: 'ms' } };
    const latest = { ...library, sources: [changed], revision: '3'.repeat(64) };
    let current = library;
    const localization = text('sources.error.conflict');
    f.behavior.process = (request, next) => {
      if (request.operation === 'sources_read') return { value: reply(current) };
      if (request.operation === 'source_context') return { value: reply(context) };
      if (request.operation === 'source_inspect') return { value: reply(report(null)) };
      if (request.operation === 'source_draft') return { value: reply({ revision: 'pins' }) };
      if (request.operation === 'sources_apply') {
        if (request.payload.expected_revision !== current.revision)
          return { value: output(JSON.stringify({ protocol_version: PROTOCOL_VERSION,
            error: { code: 'conflict', message: localization.fallback, localization } }), 2) };
        expect(request.payload.id).toBe(local.id);
        expect(request.payload.source.settings.path).toBe('/typed.json');
        expect(request.payload.source.settings.unit).toBe('ms');
        current = { ...current, revision: '4'.repeat(64) };
        return { value: reply({ ...current, backup_dir: null }) };
      }
      return next();
    };
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount({ ...PANE, viewport: { columns: 160, rows: 50 },
      props: { ...PANE.props, bodyColumns: columns, scroll: { offset: 0, bodyRows: rows } } });
    const save = { key: 'b', ctrl: true } as const;
    const reads = () => f.calls.filter(call => call.operation === 'sources_read').length;
    const writes = () => f.calls.filter(call => call.operation === 'sources_apply').length;
    const condensed = (value: string) => value.replace(/\s+/gu, '');
    const screen = async () => condensed(await visibleText(ui));
    const label = (key: string) => condensed(t(key, language));
    await keys(ui, open, 'return', 'end', 'up', 'up', 'return', { key: 'u', ctrl: true }, '/typed.json');
    expect(await screen()).toContain('/typed.json');
    current = latest;
    await keys(ui, save, save);
    expect(writes()).toBe(1);
    expect(await screen()).toContain(label('sources.form_conflict_title'));
    expect(await screen()).toContain(label('sources.form_conflict_waiting'));
    expect(await screen()).toMatch(new RegExp('J(?:' + label('sources.form_read') + '|' + label('ui.hints.reload') + ')', 'i'));
    const before = reads();
    await keys(ui, 'r');
    expect(reads()).toBe(before);
    await keys(ui, 'j');
    expect(reads()).toBe(before + 1);
    expect(await screen()).toContain(label('sources.form_conflict_changed'));
    await keys(ui, back);
    expect(await screen()).toContain('Enter' + label('sources.form_keep'));
    await keys(ui, 'return', 'return');
    expect(writes()).toBe(1);
    expect(await screen()).toContain('/typed.json');
    await keys(ui, save);
    expect(writes()).toBe(2);
    expect(current.revision).toBe('4'.repeat(64));
    expect(f.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
    await ui.unmount();
  });
}

function report(job: SourceJob | null): SourceInspection {
  const completed = job?.state === 'completed';
  return {
    source: local, jobs: job ? [job] : [], last_success: null,
    checks: [], checks_observed_at: null, checks_context: null, offset: 0, total: 0,
    view: { source_id: 'local', name: 'Local', state: completed ? 'valid' : 'missing',
      reason: completed ? 'valid' : 'not_refreshed', value: completed ? 42 : null, observed_at: null,
      freshness: 'unknown', unit: null },
    automatic: { state: 'off', reason: 'off', next_at: null, last_attempt: null, last_success: null, interval_seconds: 300 },
  };
}

function refreshJob(owner: string, id: string): SourceJob {
  const deadline = '2026-10-28T00:00:05Z';
  return {
    version: 4, consumers: [{ owner, expires_at: deadline }], trigger: 'manual', identity: 'a'.repeat(64),
    id, source_id: local.id, source_revision: local.revision, owner, context, started_at: '2026-10-28T00:00:00Z',
    deadline_at: deadline, state: 'running', reason: 'running', result: null,
  };
}

test('unknown native save keeps source inspection and refresh available while blocking binding changes', async ($, on) => {
  const f = setup(on);
  const binding = { binding: 'binding', hint: 'Local' };
  f.store.draft.display.instances.push({
    ...JSON.parse(JSON.stringify(f.store.draft.display.instances[0]!)), id: 'external',
    type_id: 'external-value', source: binding,
  });
  let job: SourceJob | null = null;
  f.behavior.process = (request, next) => {
    if (request.operation === 'sources_read') return { value: reply(library) };
    if (request.operation === 'source_context') return { value: reply(context) };
    if (request.operation === 'source_inspect') return { value: reply(report(job)) };
    if (request.operation === 'source_refresh') {
      job = refreshJob(request.payload.owner, 'pending-refresh');
      return { value: reply(job) };
    }
    if (request.operation === 'source_release') return { value: reply({ ...job, state: 'cancelled', reason: 'no_consumers' }) };
    const result = next();
    return request.operation === 'apply' ? { value: output('{') } : result;
  };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, '4', ' ', 's', open, 'return');
  expect(f.calls.some(call => call.operation === 'source_draft' && call.payload.close === false && call.payload.bindings.includes(binding.binding))).toBe(true);
  expect(await visibleText(ui)).toContain('Check the display save before changing bindings.');
  expect(await visibleText(ui)).not.toContain('Bind to a component');
  await keys(ui, 'down', 'return');
  expect(await visibleText(ui)).toContain('No value');
  expect(f.calls.filter(call => call.operation === 'sources_apply').length).toBe(0);
  await keys(ui, back, 'home', 'return');
  expect(f.calls.filter(call => call.operation === 'source_refresh').length).toBe(1);
  await ui.press({ key: 'close' });
  expect(f.calls.filter(call => call.operation === 'source_release').length).toBe(0);
  expect(f.calls.some(call => call.operation === 'source_draft' && call.payload.close)).toBe(false);
  await keys(ui, back, back, back, 'k');
  expect(f.calls.filter(call => call.operation === 'source_release').length).toBe(1);
  expect(f.calls.filter(call => call.operation === 'apply').length).toBe(1);
  expect(f.store.draft.display.instances.find(node => node.id === 'external')!.source).toEqual(binding);
  await keys(ui, 'q');
  expect(f.calls.filter(call => call.operation === 'source_draft' && call.payload.close).length).toBe(1);
  await ui.unmount();
});

for (const end of ['quit', 'close button', 'reload', 'session restart'] as const) {
  test(`native source draft owner after returning to the editor and ${end}`, async ($, on) => {
    const f = setup(on);
    f.store.draft.display.instances.push({ ...JSON.parse(JSON.stringify(f.store.draft.display.instances[0]!)),
      id: 'external', type_id: 'external-value', source: { binding: 'binding', hint: 'Local' } });
    f.behavior.process = (request, next) => {
      if (request.operation === 'sources_read') return { value: reply(library) };
      if (request.operation === 'source_context') return { value: reply(context) };
      return next();
    };
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount(PANE);
    await keys(ui, open, back);
    const reservations = () => f.calls.filter(call => call.operation === 'source_draft').map(call => call.payload);
    const owner = reservations()[0].owner;
    expect(reservations()).toEqual([{ owner, bindings: ['binding'], close: false }]);
    if (end === 'quit') {
      f.behavior.editorPaneStillOpen = true;
      await keys(ui, 'q');
      expect(f.closes.length).toBe(1);
      expect(reservations().length).toBe(1);
      f.behavior.editorPaneStillOpen = false;
      await keys(ui, 'q');
    } else if (end === 'close button') await ui.press({ key: 'close' });
    else if (end === 'reload') await keys(ui, 'r');
    else await $.session.start(START);
    expect(reservations().slice(1)).toEqual([{ owner, bindings: [], close: true }]);
    await ui.unmount();
  });
}

function checkpoint() {
  let arrive!: () => void, release!: () => void;
  const arrived = new Promise<void>(resolve => { arrive = resolve; });
  const allowed = new Promise<void>(resolve => { release = resolve; });
  return { arrived, release, async wait() { arrive(); await allowed; } };
}

for (const when of ['checking the pane', 'releasing the old owner', 'keeping the pane'] as const) {
  test(`immediate source editor reopen while ${when}`, { timeoutMs: 20000 }, async ($, on) => {
    const f = setup(on), pane = checkpoint(), release = checkpoint();
    const keeping = when === 'keeping the pane';
    let owner = '';
    f.store.draft.display.instances.push({ ...JSON.parse(JSON.stringify(f.store.draft.display.instances[0]!)),
      id: 'external', type_id: 'external-value', source: { binding: 'binding', hint: 'Local' } });
    f.behavior.process = async (request, next) => {
      if (request.operation === 'sources_read') return { value: reply(library) };
      if (request.operation === 'source_context') return { value: reply(context) };
      if (request.operation === 'source_draft' && request.payload.close && request.payload.owner === owner) await release.wait();
      return next();
    };
    const requests = (operation: string) => f.calls.filter(call => call.operation === operation);
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount(PANE), firstEpoch = (await presentation(ui)).epoch;
    await keys(ui, open, back);
    owner = requests('source_draft')[0]!.payload.owner;
    f.behavior.editorPaneStillOpen = keeping;
    if (when !== 'releasing the old owner') f.behavior.beforePaneList = () => pane.wait();
    const closing = keys(ui, 'q');
    try {
      await (when === 'releasing the old owner' ? release : pane).arrived;
      const reopening = $.command.run(RUN);
      pane.release();
      if (!keeping) await release.arrived;
      await reopening;
      await ui.redraw();
      const reopenedEpoch = (await presentation(ui)).epoch;
      expect(keeping ? reopenedEpoch === firstEpoch : reopenedEpoch > firstEpoch).toBe(true);
      expect(requests('read').length).toBe(keeping ? 1 : 2);
      expect(await ui.find({ type: 'Client' })).toBeDefined();
      await keys(ui, open);
      const active = requests('source_draft').filter(call => !call.payload.close).at(-1)!.payload.owner;
      expect(active === owner).toBe(keeping);
      release.release();
      await closing;
      await ui.redraw();
      expect((await presentation(ui)).epoch).toBe(reopenedEpoch);
      expect(await visibleText(ui)).toContain('Data sources');
      expect(requests('source_draft').filter(call => call.payload.close).map(call => call.payload.owner))
        .toEqual(keeping ? [] : [owner]);
      f.behavior.editorPaneStillOpen = false;
      await keys(ui, back, 'q');
      expect(requests('source_draft').filter(call => call.payload.close).map(call => call.payload.owner))
        .toEqual(keeping ? [owner] : [owner, active]);
    } finally {
      pane.release();
      release.release();
      await ui.unmount();
    }
  });
}

test('native source progress pauses, reads once on demand, resumes and stops on completion', async ($, on) => {
  const f = setup(on, undefined, { mockClock: true });
  const clock = mock.clock(on);
  f.behavior.panes = () => [{ id: PANE.requestId, title: 'Editor', isPlaced: true, isShown: true, isFocused: false }];
  const before = JSON.stringify(f.store.draft);
  let job: SourceJob | null = null, complete = false;
  const reads = () => f.calls.filter(call => call.operation === 'source_status').length;
  f.behavior.process = async (request, next) => {
    if (request.operation === 'sources_read') return { value: reply(library) };
    if (request.operation === 'source_context') return { value: reply(context) };
    if (request.operation === 'source_inspect') return { value: reply(report(job)) };
    if (request.operation === 'source_refresh') {
      job = refreshJob(request.payload.owner, 'local-refresh');
      return { value: reply(job) };
    }
    if (request.operation === 'source_status') {
      if (reads() === 1) {
        const staleReply = { ...job!, state: 'completed', reason: 'valid' };
        await clock.sleep(ACTIVE_REFRESH_MS);
        return { value: reply(staleReply) };
      }
      if (complete) job = { ...job!, state: 'completed', reason: 'valid' };
      return { value: reply(job) };
    }
    if (request.operation === 'source_release') return { value: reply({ ...job, state: 'cancelled', reason: 'cancelled' }) };
    return next();
  };
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, open, 'return');
  expect(f.calls.some(call => call.operation === 'source_refresh')).toBe(false);
  await keys(ui, 'return');
  await clock.advance(ACTIVE_REFRESH_MS);
  expect(reads()).toBe(1);
  await keys(ui, 'u');
  await clock.advance(3 * ACTIVE_REFRESH_MS);
  expect(reads()).toBe(1);
  expect(await visibleText(ui)).not.toContain('Refresh completed');
  await keys(ui, 'r');
  await clock.settle();
  expect(reads()).toBe(2);
  expect(await visibleText(ui)).toContain('Refresh is running.');
  await clock.advance(3 * ACTIVE_REFRESH_MS);
  expect(reads()).toBe(2);
  complete = true;
  await keys(ui, 'u');
  await clock.settle();
  expect(reads()).toBe(3);
  expect(await visibleText(ui)).toContain('Value 42');
  await clock.advance(3 * ACTIVE_REFRESH_MS);
  expect(reads()).toBe(3);
  await keys(ui, 'r');
  await clock.settle();
  expect(await visibleText(ui)).toContain('Value 42');
  expect(await visibleText(ui)).toContain('Refresh completed');
  expect(await visibleText(ui)).not.toContain('Refresh is running.');
  expect(reads()).toBe(4);
  await keys(ui, back, back, back);
  expect(f.calls.filter(call => call.operation === 'source_release').length).toBe(0);
  expect(JSON.stringify(f.store.draft)).toBe(before);
  await ui.unmount();
});

test('native observation freshness expires locally after a wall clock rollback', async ($, on) => {
  const f = setup(on, undefined, { mockClock: true });
  const start = Date.now();
  let wallTime = () => start;
  // Elapsed time still advances while the wall clock moves backwards.
  const clock = mock.clock(new Proxy(on, {
    apply(target, receiver, args) {
      if (args[0] === 'clock.now') return on('clock.now', () => ({ value: wallTime() }));
      return Reflect.apply(target, receiver, args);
    },
  }), { now: start });
  wallTime = clock.now;
  const expiresIn = 30_000;
  const observedAt = new Date(start + expiresIn - local.ttl_seconds * 1000 - 1).toISOString();
  const observation = report({ ...refreshJob('finished-owner', 'finished-observation'), state: 'completed', reason: 'valid' });
  observation.view.observed_at = observedAt;
  observation.view.freshness = 'current';
  f.behavior.panes = () => [{ id: PANE.requestId, title: 'Editor', isPlaced: true, isShown: true, isFocused: true }];
  f.behavior.process = (request, next) => {
    if (request.operation === 'sources_read') return { value: reply(library) };
    if (request.operation === 'source_context') return { value: reply(context) };
    if (request.operation === 'source_inspect') return { value: reply(observation) };
    return next();
  };
  const sourceReads = () => f.calls.filter(call => call.operation.startsWith('source_')).length;
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, open, 'return', 'down', 'return');
  await clock.settle();
  expect(await visibleText(ui)).toContain('Value 42 · Freshness current');
  const before = sourceReads();
  const rollback = 500;
  wallTime = () => clock.now() - rollback;
  await clock.advance(expiresIn);
  expect(await visibleText(ui)).toContain('Value 42 · Freshness current');
  await clock.advance(rollback);
  expect(await visibleText(ui)).toContain('Value 42 · Freshness stale');
  expect(sourceReads()).toBe(before);
  await ui.unmount();
});

test('native source inspection uses the confirmed host project and session without refreshing', async ($, on) => {
  const f = setup(on);
  await $.session.start(START);
  f.behavior.process = (request, next) => {
    if (request.operation === 'sources_read')
      return { value: reply({ version: 3, sources: [], bindings: [], automatic: [], revision: 'a'.repeat(64) }) };
    if (request.operation === 'source_context')
      return { value: reply({ project: START.cwd, session: request.payload.session, agent: null, branch: null, head: null }) };
    if (request.operation === 'source_draft') return { value: reply({ revision: 'pins' }) };
    return next();
  };
  await $.command.run(RUN);
  const ui = await $.ui.mount(PANE);
  await keys(ui, open);
  const observed = f.calls.find(call => call.operation === 'source_context')?.payload;
  expect(observed.project).toBe(START.cwd);
  expect(typeof observed.session).toBe('string');
  expect(observed.session.length > 0).toBe(true);
  expect(observed.agent).toBe(null);
  expect(f.calls.some(call => call.operation === 'source_refresh')).toBe(false);
  await ui.unmount();
});

for (const language of ['en', 'zh-CN'] as const) for (const [columns, rows] of [[32, 12], [72, 26]] as const) {
  test(`automatic policy review and receipt in the ${columns}x${rows} ${language} pane`, { timeoutMs: 25000 }, async ($, on) => {
    const f = setup(on);
    f.store.uiLanguage = language;
    const command: SourceDefinition = { ...local, id: 'compile', name: 'Compile', kind: 'command', ttl_seconds: 577,
      settings: { executable: '/fixture/node', args: ['x'.repeat(450)], cwd: '/fixture', input: {}, output: 'text', timeout_ms: 5000 } };
    const registered: SourcesResult = { version: 4, sources: [command], bindings: [], revision: 'a'.repeat(64),
      automatic: [{ source_id: command.id, enabled: false, review_revision: command.revision, interval_seconds: 300, auth_revision: 'a'.repeat(64) }] };
    f.behavior.process = (request, next) => {
      if (request.operation === 'sources_read') return { value: reply(registered) };
      if (request.operation === 'source_context') return { value: reply(context) };
      if (request.operation === 'source_inspect') {
        const clean = report(null);
        return { value: reply({ ...clean, source: command, view: { ...clean.view, source_id: command.id, name: command.name } }) };
      }
      if (request.operation === 'source_review') {
        expect(request.payload.id).toBe(command.id);
        return { value: reply({ source: command, review_revision: command.revision }) };
      }
      if (request.operation === 'sources_apply') {
        expect(request.payload).toEqual({ action: 'auto-on', id: command.id, expected_revision: registered.revision,
          review_revision: command.revision, interval_seconds: 360 });
        registered.revision = 'b'.repeat(64);
        registered.automatic[0] = { ...registered.automatic[0]!, enabled: true, interval_seconds: 360 };
        return { value: reply({ ...registered, backup_dir: null }) };
      }
      return next();
    };
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount({ ...PANE, viewport: { columns: 160, rows: 50 },
      props: { ...PANE.props, bodyColumns: columns, scroll: { offset: 0, bodyRows: rows } } });
    expect((await presentation(ui)).displayColumns).toBe(columns);
    expect((await presentation(ui)).displayRows).toBe(rows);
    const compact = (value: string) => value.replace(/\s+/gu, '');
    const screen = async () => compact(await visibleText(ui));
    const saved = (on: boolean, seconds: number) => compact(t('sources.policy_saved', language, {
      state: t(on ? 'values.on' : 'values.off', language), interval: seconds,
    }));
    const pending = (seconds: number) => compact(t('sources.policy_pending', language, { state: t('values.on', language), interval: seconds }));
    const selectReview = async () => {
      await keys(ui, 'home', 'down', 'down', 'down', 'down', 'down', 'return');
      expect(await screen()).toContain(compact(t('sources.auto-review', language)));
    };
    await keys(ui, open, 'return');
    await selectReview();
    expect(await screen()).toContain(saved(false, 300));
    expect(await screen()).toContain(pending(300));
    await keys(ui, 'end', 'right');
    expect(await screen()).toContain('577');
    expect(await screen()).toContain(saved(false, 300));
    expect(await screen()).toContain(pending(360));
    expect(f.calls.some(call => call.operation === 'sources_apply')).toBe(false);
    await keys(ui, 'return');
    const parts = wrapEditorLine({ text: t('sources.automatic_saved', language) }, contentColumns(columns, rows)).map(row => compact(row.text));
    const screens = [await screen()];
    for (let page = 0; page < parts.length && !parts.every(line => screens.some(value => value.includes(line))); page++) {
      expect(screens.at(-1)).toContain('PgUp/PgDn');
      await keys(ui, 'pagedown');
      screens.push(await screen());
    }
    expect(parts.every(line => screens.some(value => value.includes(line)))).toBe(true);
    await selectReview();
    expect(await screen()).toContain(saved(true, 360));
    await keys(ui, 'end', 'right');
    expect(await screen()).toContain(pending(420));
    await keys(ui, back);
    await selectReview();
    expect(await screen()).toContain(saved(true, 360));
    expect(await screen()).toContain(pending(360));
    expect(f.calls.filter(call => call.operation === 'sources_apply').length).toBe(1);
    expect(f.calls.some(call => call.operation === 'source_refresh' || call.operation === 'apply')).toBe(false);
    await ui.unmount();
  });
}
