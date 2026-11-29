import { expect, test } from 'claude-code/testing';
import type { DisplayProfile, ProfilesResult, ResolvedConfiguration } from '../../lib/generated-contracts.ts';
import { t } from '../../lib/i18n/index.ts';
import { BASE, keys, nodeText, PANE, presentation, readResult, reply, RUN, setup, START, visibleText } from '../fixtures.ts';

for (const [columns, rows] of [[32, 12], [72, 26]] as const) for (const language of ['en', 'zh-CN'] as const) {
  test(`rebound scheme shows A, B and the complete reviewed project at ${columns}×${rows} in ${language}`, { timeoutMs: 20000 }, async ($, on) => {
    const fixture = setup(on);
    fixture.store.uiLanguage = language;
    const tr = (key: string, params: Record<string, string> = {}) => t(key, language, params);
    const root = '/work/area-with-context/long-folder-with-projects/terminal-review-root';
    const other: DisplayProfile = { name: 'B', id: 'other-id', display: BASE.display };
    let saved: DisplayProfile | null = null;
    const library = (): ProfilesResult => ({
      version: 1, revision: 'a'.repeat(64), profiles: saved ? [other, saved] : [other],
      bindings: saved ? [{ root, profile_id: other.id }] : [],
    });
    fixture.behavior.process = (request, next) => {
      if (request.operation === 'profiles_read') return { value: reply(request.payload.project_path
        ? { ...library(), project_review: { root, bindings: [], revision: 'b'.repeat(64) } } : library()) };
      if (request.operation === 'profiles_apply') {
        expect(request.payload.name).toBe('A');
        saved = { name: 'A', id: 'saved-id', display: request.payload.display };
        return { value: reply({ ...library(), changed: true, backup_dir: '/fixture/backup', bindings: [{ root, profile_id: saved.id }] }) };
      }
      const target = request.payload.target;
      if (request.operation === 'read' && saved &&
          (target?.kind === 'profile' && target.id === saved.id || target?.kind === 'project' && target.path === root)) {
        const project = target.kind === 'project', profile = project ? other : saved;
        const configuration: ResolvedConfiguration = { target, profile_id: profile.id, profile_name: profile.name,
          project_root: project ? root : null, reason: 'profile', shared_projects: project ? [root] : [] };
        return { value: reply({ ...readResult({ display: profile.display, host: BASE.host }), configuration }) };
      }
      return next();
    };
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount({ ...PANE, viewport: { columns: 160, rows: 50 },
      props: { ...PANE.props, bodyColumns: columns, scroll: { offset: 0, bodyRows: rows } } });
    const measured = await presentation(ui);
    expect([measured.columns, measured.rows, measured.displayColumns, measured.displayRows]).toEqual([columns, rows, columns, rows]);

    await keys(ui, { key: 'o', ctrl: true }, 'down', 'down', 'down', 'return', 'A', 'return',
      { key: 'u', ctrl: true }, '/alias', 'return', 'up', 'return');
    expect(await visibleText(ui)).toContain(tr('profiles.resolve_title'));
    const facts = [tr('profiles.saved_named', { name: 'A' }), tr('profiles.project_uses', { name: 'B' })];
    const seen = new Set<string>(), projectLabel = tr('profiles.confirm_project', { path: '' }).trim();
    let rootRead = 0;
    for (let page = 0; page < 18; page++) {
      const { frame } = await presentation(ui);
      const lines = frame.flatMap(([type], index) => type === 'Text' ? [nodeText(frame, index).trim()] : []);
      const visible = lines.join('').replace(/\s/gu, '');
      for (const fact of facts) if (visible.includes(fact.replace(/\s/gu, ''))) seen.add(fact);
      for (const line of lines) {
        const part = (line.startsWith(projectLabel) ? line.slice(projectLabel.length) : line).trim().replace(/…$/u, '');
        if (!part) continue;
        const start = root.indexOf(part);
        if (start >= 0 && start <= rootRead) rootRead = Math.max(rootRead, start + part.length);
      }
      if (rootRead === root.length && seen.size === facts.length) break;
      await keys(ui, 'pagedown');
    }
    expect([...seen].sort()).toEqual(facts.sort());
    expect(root.slice(rootRead)).toBe('');
    await keys(ui, 'return', 's');
    expect(await visibleText(ui)).toContain(tr('profiles.resolve_title'));
    expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
    await keys(ui, 'down', 'return');
    const reads = fixture.calls.filter(call => call.operation === 'read');
    expect(reads.at(-1)?.payload.target).toEqual({ kind: 'profile', id: 'saved-id' });
    expect(fixture.calls.filter(call => call.operation === 'profiles_apply')).toHaveLength(1);
    await ui.unmount();
  });
}
