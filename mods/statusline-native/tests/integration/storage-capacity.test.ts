import { expect, mock, test, type Mounted } from 'claude-code/testing';
import {
  PROTOCOL_VERSION, STORAGE_PAGE_SIZE, type BackupRestoreReview, type PackageStatus,
  type StorageEntry, type StorageInventory,
} from '../../lib/generated-contracts.ts';
import { t, type Language } from '../../lib/i18n/index.ts';
import { withinBudget } from '../../ui/frame.ts';
import {
  clientKey, keys, output, PANE, presentation, previewDraft, reply, RUN, selectSetting,
  selectedSetting, setup, START, visibleText,
} from '../fixtures.ts';

type Pane = Mounted<'terminal', 'Pane'>;
const time = '2025-10-28T00:00:00Z';
const stored = 'a'.repeat(64);
const restored = 'b'.repeat(64);
const reviewed = 'c'.repeat(64);
const removable = 'd'.repeat(64);

function packageStatus(config: string): PackageStatus {
  return { version: 1, backend_version: 'test', captured_at: time, revision: stored, prefix: null, entry: null,
    config_dir: config, current: null, previous: null, channel: null, node_version: '24.21.0',
    host: '2.1.310', compatible: false, reasons: ['not_installed'], pending: null, history: [], offset: 0, total: 0 };
}

function entry(config: string, index: number, kind: 'backup' | 'cache' = 'backup'): StorageEntry {
  const name = 'B' + String(index).padStart(3, '0');
  return { id: kind === 'backup' ? 'current:cli-config-apply-20251028-000000-' + index : 'cache-' + index,
    revision: removable, kind, name, owner: config, path: config + '/records/' + name + '/ ITEM-END',
    bytes: 2048, created_at: time, references: [], reasons: [], removable: true, restorable: kind === 'backup' };
}

function inventory(config: string, items: StorageEntry[], offset = 0, id?: string, incomplete = false): StorageInventory {
  const selected = id === undefined ? items : items.filter(item => item.id === id);
  return { version: 1, config_dir: config, prefix: null, revision: stored, offset, total: selected.length,
    total_bytes: items.length * 2048, reclaimable_bytes: items.filter(item => item.removable).length * 2048,
    incomplete, recovery: [], rows: selected.slice(offset, offset + STORAGE_PAGE_SIZE) };
}

function screen(ui: Pane): Promise<string> {
  return visibleText(ui).then(value => value.replace(/\s+/gu, ' '));
}

function selection(label: string): string {
  // Confirming a row must depend on focus, even when the same label appears elsewhere.
  return '› Enter · ' + label;
}

async function focusCommand(ui: Pane, label: string): Promise<void> {
  const marker = selection(label);
  for (let i = 0; i < 64; i++) {
    if ((await screen(ui)).includes(marker)) return;
    await keys(ui, 'down');
  }
  throw new Error('Could not focus the storage command ' + marker);
}

function body(columns: number, rows: number) {
  return { ...PANE.props, bodyColumns: columns, scroll: { offset: 0, bodyRows: rows } };
}

async function openStorage(ui: Pane, language: Language): Promise<void> {
  await keys(ui, '4');
  await selectSetting(ui, 'package-management');
  await keys(ui, 'return', 'end');
  expect(await screen(ui)).toContain(selection(t('storage.ui.open', language)));
  await keys(ui, 'return');
}

async function checkBudget(ui: Pane, columns: number, rows: number): Promise<void> {
  const props = await presentation(ui);
  expect([props.columns, props.rows]).toEqual([columns, rows]);
  expect(props.displayColumns >= 32 && props.displayColumns <= columns).toBe(true);
  expect(props.displayRows >= 12 && props.displayRows <= rows).toBe(true);
  expect(withinBudget(props)).toBe(true);
  expect(withinBudget(await ui.drawn())).toBe(true);
  expect(withinBudget(await ui.drawn({ in: await clientKey(ui) }))).toBe(true);
}

test('Native storage pages keep their selected backup and default cancel across large reports and resize', { timeoutMs: 40000 }, async ($, on) => {
  const config = '/fixture/目录👩🏽‍💻é/' + '记录/备份/状态/'.repeat(156) + 'CONFIG-END';
  const f = setup(on, undefined, { mockClock: true, configuredDirectory: config });
  const clock = mock.clock(on);
  const language = 'zh-CN';
  f.store.uiLanguage = language;
  const items = Array.from({ length: STORAGE_PAGE_SIZE * 2 + 1 }, (_, index) => entry(config, index));
  const backup = items[STORAGE_PAGE_SIZE]!;
  const protectedBackup: StorageEntry = { ...items[STORAGE_PAGE_SIZE + 1]!, removable: false,
    references: ['active-transaction'], reasons: ['referenced'] };
  items[STORAGE_PAGE_SIZE + 1] = protectedBackup;
  const roles = ['display', 'profiles', 'sources', 'external-editor', 'native-editor', 'collection', 'ui-language', 'shortcuts', 'settings'];
  const review: BackupRestoreReview = { version: 1, id: backup.id, revision: reviewed, config_dir: config, legacy: true,
    preserved_count: 3900, warnings: ['legacy_backup'], files: roles.map((role, index) => ({
      role, path: config + '/ R' + index + '-END', action: role === 'settings' ? 'merge' : 'replace', state: 'before',
      current: stored, proposed: restored, fields: role === 'settings' ? ['statusLine.padding'] : [],
    })) };
  expect(withinBudget(review)).toBe(false);
  f.behavior.process = (request, next) => {
    if (request.operation === 'package_status') return { value: reply(packageStatus(config)) };
    if (request.operation === 'storage_inventory') {
      expect(request.payload.prefix).toBe(null);
      return { value: reply(inventory(config, items, request.payload.offset)) };
    }
    if (request.operation === 'backup_review') {
      expect(request.payload).toEqual({ id: backup.id });
      return { value: reply(review) };
    }
    return next();
  };

  const saved = JSON.stringify(f.store.draft);
  await $.session.start(START);
  await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, viewport: { columns: 100, rows: 219 }, props: body(72, 213) });
  await keys(ui, 'd');
  await clock.advance(250);
  const draft = JSON.stringify(previewDraft(f));
  expect(draft).not.toBe(saved);
  await openStorage(ui, language);
  await checkBudget(ui, 72, 213);
  expect(await screen(ui)).toContain(t('storage.ui.capacity', language, { total: '66.0 KiB', reclaimable: '64.0 KiB' }));
  expect(await screen(ui)).not.toContain(backup.name);
  expect(f.calls.find(call => call.operation === 'storage_inventory')?.argv.at(-1)).toBe(config);
  await keys(ui, 'end');
  expect(await screen(ui)).toContain(selection(t('storage.ui.next_page', language)));
  await keys(ui, 'return');
  expect(f.calls.filter(call => call.operation === 'storage_inventory').map(call => call.payload.offset)).toEqual([0, STORAGE_PAGE_SIZE]);
  expect(await screen(ui)).not.toContain(items[0]!.name);

  const reviewRestore = t('storage.ui.review_restore', language);
  const reviewCleanup = t('storage.ui.review_cleanup', language);
  const cancel = selection(t('ui.hints.cancel', language));
  await focusCommand(ui, backup.name);
  await keys(ui, 'return');
  await focusCommand(ui, reviewRestore);
  await keys(ui, 'return');
  await checkBudget(ui, 72, 213);
  expect(await screen(ui)).toContain(cancel);
  const observed = new Set<string>();
  let previousStart = 0, previousEnd = 0;
  for (;;) {
    const page = await screen(ui);
    const position = /\b(\d+)–(\d+)\/(\d+)\b/u.exec(page);
    if (!position) throw new Error('The restore report must show its detail range');
    const [start, end, total] = position.slice(1).map(Number) as [number, number, number];
    // The last window may overlap the previous one. It still has to advance
    // and every displayed range must touch the preceding one.
    expect(start > previousStart && start <= previousEnd + 1).toBe(true);
    expect(end > previousEnd && end <= total).toBe(true);
    const unfolded = page.replace(/\s/gu, '');
    for (let index = 0; index < roles.length; index++) {
      const marker = 'R' + index + '-END';
      if (unfolded.includes(marker)) observed.add(marker);
    }
    expect(unfolded).toContain(cancel.replace(/\s/gu, ''));
    if (end === total) break;
    previousStart = start;
    previousEnd = end;
    await keys(ui, 'pagedown');
  }
  expect(observed.size).toBe(roles.length);
  expect(JSON.stringify(await presentation(ui))).not.toContain('"files":');

  await ui.resize({ columns: 60, rows: 18 });
  await ui.redraw(body(32, 12));
  await checkBudget(ui, 32, 12);
  expect(await screen(ui)).toContain(cancel);
  await keys(ui, 'home');
  for (let page = 0; page < 8 && !(await screen(ui)).includes('👩🏽‍💻'); page++) await keys(ui, 'pagedown');
  expect(await screen(ui)).toContain('👩🏽‍💻');
  await keys(ui, 'return');
  expect(await screen(ui)).toContain(selection(reviewRestore));
  await focusCommand(ui, reviewCleanup);
  await keys(ui, 'return');
  await checkBudget(ui, 32, 12);
  expect(await screen(ui)).toContain(cancel);
  await keys(ui, 'end');
  expect(await screen(ui)).toContain(cancel);
  await keys(ui, 'down');
  expect(await screen(ui)).toContain(selection(t('storage.ui.confirm_cleanup', language)));
  await keys(ui, 'up', 'return');
  expect(await screen(ui)).toContain(selection(reviewCleanup));
  await keys(ui, { key: 'g', ctrl: true });
  expect(await screen(ui)).toContain(selection(backup.name));
  await keys(ui, 'down');
  expect(await screen(ui)).toContain(selection(protectedBackup.name));
  await keys(ui, 'return', 'down', 'down');
  expect(await screen(ui)).toContain(selection(reviewRestore));
  expect(await screen(ui)).not.toContain(reviewCleanup);
  await keys(ui, 'q', 'q', 'q');
  expect(await selectedSetting(ui, 'package-management')).toBe(true);
  expect(f.calls.filter(call => ['backup_restore', 'storage_cleanup', 'apply'].includes(call.operation))).toHaveLength(0);
  expect(JSON.stringify(f.store.draft)).toBe(saved);
  expect(JSON.stringify(previewDraft(f))).toBe(draft);
  await ui.unmount();
});

for (const action of ['restore', 'cleanup'] as const) {
  test(`Native storage checks a lost ${action} reply without resubmitting it`, { timeoutMs: 20000 }, async ($, on) => {
    const config = '/fixture/claude', row = entry(config, 0, action === 'restore' ? 'backup' : 'cache');
    const f = setup(on, undefined, { configuredDirectory: config });
    const operation = action === 'restore' ? 'backup_restore' : 'storage_cleanup';
    const request = action === 'restore' ? { id: row.id, revision: reviewed } : { prefix: null, id: row.id, revision: removable };
    let changed = false, checks = 0;
    f.behavior.process = (wire, next) => {
      if (wire.operation === 'package_status') return { value: reply(packageStatus(config)) };
      if (wire.operation === 'storage_inventory') {
        const { offset, id } = wire.payload;
        if (id !== undefined) expect(wire.payload).toEqual({ prefix: null, offset: 0, id: row.id });
        const lookupRoot = id !== undefined && ++checks === 1 ? '/fixture/another-claude' : config;
        return { value: reply(inventory(lookupRoot, changed && action === 'cleanup' ? [] : [row], offset, id)) };
      }
      if (wire.operation === 'backup_review') {
        expect(wire.payload).toEqual({ id: row.id });
        const files: BackupRestoreReview['files'] = [{ role: 'display', path: config + '/display.json', state: 'before',
          action: changed ? 'unchanged' : 'replace', current: changed ? restored : stored, proposed: restored, fields: [] }];
        const report: BackupRestoreReview = { version: 1, id: row.id, revision: reviewed, config_dir: config,
          preserved_count: 0, legacy: false, files: changed && ++checks === 1 ? [] : files, warnings: [] };
        return { value: reply(report) };
      }
      if (wire.operation === operation) {
        expect(wire.payload).toEqual(request);
        expect(changed).toBe(false);
        changed = true;
        if (action === 'restore') {
          f.store.draft.display.use_colors = false;
          f.store.revision = restored;
        }
        return { value: output(JSON.stringify({ protocol_version: PROTOCOL_VERSION,
          error: { code: 'io_error', message: 'Connection closed during result delivery', localization: null } }), 2) };
      }
      return next();
    };

    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount({ ...PANE, viewport: { columns: 140, rows: 36 }, props: body(108, 28) });
    await openStorage(ui, 'en');
    await focusCommand(ui, row.name);
    await keys(ui, 'return');
    await focusCommand(ui, t('storage.ui.review_' + action, 'en'));
    await keys(ui, 'return');
    expect(await screen(ui)).toContain(selection(t('ui.hints.cancel', 'en')));
    await keys(ui, 'down', 'return');
    expect(await screen(ui)).toContain(t('storage.ui.unknown', 'en'));
    expect(f.calls.filter(call => call.operation === operation)).toHaveLength(1);
    const verify = t('storage.ui.verify', 'en');
    if (action === 'cleanup') {
      await keys(ui, 'q', 'q');
      await openStorage(ui, 'en');
      await keys(ui, 'home');
    }
    expect(await screen(ui)).toContain(selection(verify));
    await keys(ui, 'return');
    expect(await screen(ui)).toContain(t('storage.ui.unknown', 'en'));
    expect(checks).toBe(1);
    const beforeReadback = f.calls.filter(call => call.operation === 'read').length;
    await focusCommand(ui, verify);
    await keys(ui, 'return');
    expect(await screen(ui)).toContain(t('storage.ui.verified_' + action, 'en'));
    expect(await screen(ui)).not.toContain(selection(verify));
    expect(checks).toBe(2);
    expect(f.calls.filter(call => call.operation === operation).map(call => call.payload)).toEqual([request]);
    expect(f.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
    if (action === 'restore') expect(f.calls.filter(call => call.operation === 'read').length).toBe(beforeReadback + 1);
    await checkBudget(ui, 108, 28);
    await ui.unmount();
  });
}
