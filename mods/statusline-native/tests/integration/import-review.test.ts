import { PROTOCOL_VERSION } from '../../lib/generated-contracts.ts';
import { expect, test } from 'claude-code/testing';
import { copyDraft } from '../../lib/editor/draft.ts';
import { differences } from '../../lib/editor/import-differences.ts';
import { t } from '../../lib/i18n/index.ts';
import { component, nodeText, presentation, setup, START, RUN, PANE, keys, reply, selectSetting, output, previewDraft, visibleText } from '../fixtures.ts';

const change = {section:'host',kind:'change',scope:null,item_id:null,path:['host','padding'],before:0,after:7,
  label:{key:'review.fields.padding',params:{},fallback:'Padding'}};

test('selective native review keeps host settings and accepts only the selected theme', {timeoutMs:20000}, async ($, on) => {
  const fixture=setup(on), imported=copyDraft(fixture.store.draft);
  imported.host.padding=7; imported.display.theme='light';
  fixture.behavior.process=(request,next)=>request.operation==='review_import' ? {value:reply({draft:imported,changes:[change]})} : next();
  await $.session.start(START); await $.command.run(RUN); const ui=await $.ui.mount(PANE);
  await keys(ui,'4'); await selectSetting(ui,'import-file'); await keys(ui,'return','return','s');
  expect(previewDraft(fixture)).toEqual(fixture.store.draft);
  await keys(ui,'return','a');
  expect(await visibleText(ui)).toContain('No import fields selected.');
  expect(previewDraft(fixture)).toEqual(fixture.store.draft);
  await keys(ui,'s');
  await keys(ui,'down','down','down','down',' ','return','a');
  expect(previewDraft(fixture).display.theme).toBe('light');
  expect(previewDraft(fixture).host.padding).toBe(0);
  expect(fixture.calls.some(call=>call.operation==='apply')).toBe(false);
});

test('import review previews a candidate, cancels unchanged, then accepts without saving or rereading', {timeoutMs:20000}, async ($, on) => {
  const fixture=setup(on), imported=copyDraft(fixture.store.draft);
  imported.host.padding=7; imported.display.statusline_language='zh-CN';
  fixture.behavior.process=(request,next)=>request.operation==='review_import' ? {value:reply({draft:imported,changes:[change]})} : next();
  await $.session.start(START); await $.command.run(RUN);
  const ui=await $.ui.mount(PANE);
  await keys(ui,'4',' ');
  await selectSetting(ui,'import-file');
  await keys(ui,'return','return');
  expect(await visibleText(ui)).toContain('Review import');
  const reviewInput = fixture.calls.filter(call => call.operation === 'review_import').at(-1)!.payload.draft;
  expect(reviewInput.display.use_colors).toBe(false);
  expect(reviewInput.host.padding).toBe(0);
  await keys(ui,'return','tab','s');
  expect(fixture.calls.some(call=>call.operation==='apply')).toBe(false);
  expect(fixture.calls.filter(call=>call.operation==='preview').some(call=>call.payload.draft.host.padding===7)).toBe(true);
  await keys(ui,{key:'g',ctrl:true});
  expect(await visibleText(ui)).toContain('Tool settings');
  expect(previewDraft(fixture).display.use_colors).toBe(false);
  await keys(ui,'return','return','a');
  expect(previewDraft(fixture).host.padding).toBe(7);
  expect(fixture.store.revision).toBe('0'.repeat(64));
  expect(fixture.calls.filter(call=>call.operation==='review_import').length).toBe(2);
  expect(fixture.calls.some(call=>call.operation==='apply')).toBe(false);
  await keys(ui,'s');
  expect(fixture.store.draft.host.padding).toBe(7);
  expect(fixture.calls.filter(call => call.operation === 'apply').at(-1)!.payload.expected_revision).toBe('0'.repeat(64));
  expect(fixture.calls.filter(call=>call.operation==='review_import').length).toBe(2);
  await ui.unmount();
});

test('invalid imports and post-acceptance save conflicts preserve the draft', {timeoutMs:20000}, async ($, on) => {
  const fixture=setup(on), imported=copyDraft(fixture.store.draft);
  imported.host.padding=7;
  let invalid=true;
  fixture.behavior.process=(request,next)=> {
    if(request.operation==='review_import') return invalid ? {value:output(JSON.stringify({protocol_version:PROTOCOL_VERSION,error:{code:'invalid_configuration',message:'Invalid file',localization:null}}),2)} : {value:reply({draft:imported,changes:[change]})};
    if(request.operation==='apply') return {value:output(JSON.stringify({protocol_version:PROTOCOL_VERSION,error:{code:'configuration_conflict',message:'Changed externally',localization:null}}),2)};
    return next();
  };
  await $.session.start(START); await $.command.run(RUN); const ui=await $.ui.mount(PANE);
  await keys(ui,'4',' '); await selectSetting(ui,'import-file'); await keys(ui,'return','return');
  expect(await visibleText(ui)).toContain('Tool settings');expect(previewDraft(fixture).display.use_colors).toBe(false);
  invalid=false; await keys(ui,'return','return','a','s','tab');
  expect(previewDraft(fixture).host.padding).toBe(7);
  expect(fixture.store.revision).toBe('0'.repeat(64));
  expect(fixture.store.draft.host.padding).toBe(0);
  expect(fixture.calls.filter(call => call.operation === 'apply').at(-1)!.payload.expected_revision).toBe('0'.repeat(64));
  await ui.unmount();
});

for (const language of ['en', 'zh-CN'] as const) for (const [columns, rows] of [[32, 12], [72, 26]] as const) {
  test(`single-row import sample follows its real request at ${columns}×${rows} in ${language}`, { timeoutMs: 20000 }, async ($, on) => {
    const fixture = setup(on), base = copyDraft(fixture.store.draft);
    fixture.store.uiLanguage = language;
    fixture.store.shortcuts = { ...fixture.store.shortcuts, bindings: { 'preview-width': 'J' }, revision: '3'.repeat(64) };
    const span = (text: string) => [{ text, bold: false, foreground: null, background: null }];
    fixture.behavior.process = (request, next) => {
      if (request.operation === 'review_import') {
        const candidate = copyDraft(request.payload.draft);
        candidate.display.instances = [{ ...component('text'), id: 'import-candidate', text: 'IMPORTED' }];
        candidate.host.padding = 7;
        return { value: reply({ draft: candidate, changes: differences(request.payload.draft, candidate) }) };
      }
      if (request.operation === 'preview') return { value: reply({ sample: true, scenario: request.payload.scenario,
        main: [span(request.payload.draft.display.instances[0]?.text ?? 'ORIGINAL')], subagents: [span('AGENTS')] }) };
      return next();
    };
    await $.session.start(START); await $.command.run(RUN);
    const ui = await $.ui.mount({ ...PANE, viewport: { columns: 160, rows: 50 },
      props: { ...PANE.props, bodyColumns: columns, scroll: { offset: 0, bodyRows: rows } } });
    const sample = async () => {
      const projected = await presentation(ui);
      expect([projected.displayColumns, projected.displayRows]).toEqual([columns, rows]);
      return nodeText(projected.frame, projected.frame.findIndex(node => node[1].key === 'preview-region'));
    };
    const previewRequest = () => fixture.calls.filter(call => call.operation === 'preview').at(-1)!.payload;
    const compact = (value: string) => value.replace(/\s+/gu, '');
    await keys(ui, '4'); await selectSetting(ui, 'import-file'); await keys(ui, 'return', 'return');
    const first = await sample();
    expect(first).toContain('IMPORTED');
    expect(first).toContain(t('preview.evidence.padding_short', language, { padding: 7 }));
    if (columns < 40) {
      expect(first).toContain(t('preview.evidence.sample_short', language));
      expect(first).toContain(t('preview.subject.import.short', language).slice(0, 2));
    } else {
      expect(first).toContain(t('preview.subject.import', language));
      expect(first).toContain(t('preview.scenario.normal', language));
    }
    await keys(ui, { key: 'v', ctrl: true }, 'j');
    const warning = await sample();
    expect(warning).toContain(t('preview.scenario.warning', language).slice(0, columns < 40 ? 2 : undefined));
    expect(warning).toContain(columns < 40 ? '32c' : '40c');
    expect(warning).toContain(t('preview.scope.main', language));
    expect(previewRequest().scenario).toBe('warning');
    expect(previewRequest().width).toBe(columns < 40 ? 32 : 40);
    expect(previewRequest().draft.display.instances[0].text).toBe('IMPORTED');
    expect(previewRequest().draft.host.padding).toBe(7);
    await keys(ui, 'tab');
    expect(await sample()).toContain(t(columns < 40 ? 'preview.scope.subagent.short' : 'preview.scope.subagent', language));
    expect(await sample()).toContain(t('preview.evidence.padding_short', language, { padding: 0 }));
    expect(await sample()).toContain('AGENTS');
    await keys(ui, 's');
    const selecting = compact(await visibleText(ui));
    expect(selecting).toContain(compact('Enter ' + t('ui.hints.review', language)));
    expect(selecting).not.toContain(compact('Enter ' + t('ui.hints.details', language)));
    await keys(ui, 'return', { key: 'g', ctrl: true });
    expect(await sample()).toContain('ORIGINAL');
    expect(fixture.calls.filter(call => call.operation === 'apply')).toHaveLength(0);
    expect(fixture.store.draft).toEqual(base);
    await ui.unmount();
  });
}
