import { changesTitle, changesView, reviewedSaveNotice } from '../../lib/editor/change-review.ts';
import { reuseView } from '../../lib/editor/reuse-manager.ts';
import { packageNotice, packageTitle, packageView } from '../../lib/editor/package-view.ts';
import { packageCanPause } from '../../lib/editor/package-manager.ts';
import { packageRefreshError } from '../../lib/editor/package-observation.ts';
import { diagnosisOutput, diagnosisPage } from '../../lib/editor/diagnosis-view.ts';
import { editorPreview, previewCaption, previewRowHint, samplePreview, secondaryPreviewCaption } from '../../lib/editor/preview-view.ts';
import { colorResultNotice, colorsTitle, colorsView, isColorResult } from '../../lib/editor/color-manager.ts';
import { iconPickerView } from '../../lib/editor/icon-picker.ts';
import { EDITOR_PAGES } from '../../lib/editor/draft.ts';
import { alignmentsView } from '../../lib/editor/alignment-manager.ts';
import { groupsTitle, groupsView } from '../../lib/editor/group-manager.ts';
import { sourceCanPause, sourcesTitle, sourcesView } from '../../lib/editor/source-manager.ts';
import { compactLayoutField, componentDetailPage, componentDetailPending, layoutTargetCaption } from '../../lib/editor/component-detail.ts';
import { quickContext, quickHeading, quickView } from '../../lib/editor/quick-setup.ts';
import { inputView, textInput } from '../../lib/editor/text-input.ts';
import type { ClientElements, RenderElement, TextProps } from 'claude-code';
import type { SampleRequest, View } from '../../lib/session.ts';
import { preferenceForKey } from '../../lib/preferences.ts';
import { draftContextLine, pendingCloseParts } from '../../lib/client/draft-context.ts';
import { settingRows, shortcutContext } from '../../lib/client/settings.ts';
import { compactScopeLabelField, settingNotice } from '../../lib/editor/settings.ts';
import { catalogEmptyLine, formWindow, pageWindow, searchMatchSummary } from '../../lib/editor/navigation.ts';
import { clip, column, displayWidth, contentColumns, editorBodySizeLines, headerColumns, MIN_COLUMNS, MIN_ROWS } from '../layout.ts';
import { editorLayout } from './help.ts';
import { paintFresh, type PaintPart } from '../frame.ts';
import { chromeRow, rowStyle, styles } from '../theme.ts';
import { section, sectionTitleColumns } from '../components/section.ts';
import { previewAppearance, previewLine, previewText } from '../components/preview.ts';
import { editorLine, inputSpans, shortcuts, spanLine } from '../components/shortcuts.ts';
import type { TextSpan } from '../components/shortcuts.ts';
import { t, renderMessage } from '../../lib/i18n/index.ts';
import { viewMessage, preferenceResult } from '../../lib/i18n/messages.ts';
import { settingPresentation, preferenceLabel, noticeShortcuts } from '../../lib/i18n/presentation.ts';
import { itemSpans } from '../components/catalog.ts';
import { catalogMarker, compactInstanceName, instanceName } from '../../lib/editor/instances.ts';
import type { ItemDetailRow } from '../../lib/editor/item-detail.ts';
import { importReviewCapacity, importReviewHeading, importShortcutHelp, reviewRows } from '../../lib/editor/import-review.ts';
import { profilesTitle, profilesView, targetLabel } from '../../lib/editor/profile-manager.ts';
import { shortcutPanelView } from '../../lib/editor/shortcut-settings.ts';
import { editorLineSpans, hintLine, prependLine, sectionDivider, type EditorLine } from '../../lib/editor/hints.ts';
import { itemDecorationNotice, layoutFormNotice } from '../../lib/editor/forms.ts';
import { wrapText } from '../text.ts';

/** Ctrl+G unwinds the current modal one level at a time before K reaches the editor. */
function saveCheckBackSteps(e: NonNullable<View['editor']>): number {
  if (e.changeReview) return e.changeReview.input || e.changeReview.confirm ? 2 : 1;
  if (e.diagnosis) return e.diagnosis.input || e.diagnosis.report ? 2 : 1;
  const page = e.sources?.page;
  if (!page || page === 'form-conflict') return 0;
  if (e.sources?.bindingDetails) return 4;
  return page === 'list' ? 1 : ['actions', 'kind', 'bindings'].includes(page) ? 2 : 3;
}

const itemDetailStyles = {
  heading: { ...styles.accent, bold: true },
  body: { bold: false },
  example: { ...styles.accent, bold: false },
  note: { ...styles.muted, bold: false },
  error: { ...styles.error, bold: false },
} satisfies Record<ItemDetailRow['kind'], TextProps>;

function tabSpans(labels: readonly string[], active: (typeof EDITOR_PAGES)[number], numbered: boolean): TextSpan[] {
  const tabs: TextSpan[] = [];
  labels.forEach((label, i) => {
    const selected = EDITOR_PAGES[i] === active;
    const number = String(i + 1);
    if (numbered) {
      tabs.push({ text: (i ? ' ' : '') + (selected ? '[' + number + ']' : number), style: selected ? styles.accent : styles.key });
      return;
    }
    if (i) tabs.push({ text: ' · ', style: styles.muted });
    tabs.push({ text: number, style: styles.key });
    tabs.push({ text: ' ' + (selected ? '[' + label + ']' : label), style: { ...(selected ? styles.accent : styles.muted), bold: false } });
  });
  return tabs;
}

export function draw(
  ui: ClientElements, view: View, columns: number, rows: number, capacityNotice = '', paneColumns = columns,
  onSample?: (sample: SampleRequest) => void,
  part: PaintPart = paintFresh,
): RenderElement {
  const language = view.language ?? 'en';
  const tr = (key: string, params: Record<string, unknown> = {}) => t(key, language, params);
  const e = view.editor;
  const available = columns >= MIN_COLUMNS && rows >= MIN_ROWS;
  const inner = contentColumns(columns, rows);
  const titleColumns = sectionTitleColumns(columns);
  const line = (value: string | EditorLine, style: TextProps = {}, width = inner) => {
    if (typeof value !== 'string' && (value.caret || value.keys?.length))
      return part(['line', value, width, style], () => editorLine(ui, value, width, style));
    return ui.Text({ wrap: 'truncate', ...styles.text, ...style, children: [clip(typeof value === 'string' ? value : value.text, width)] });
  };
  if (!available || !e)
    return ui.Box({
      backgroundColor: styles.text.backgroundColor,
      width: columns, height: rows, flexDirection: 'column', overflow: 'hidden',
      children: [
        ...(!available
          ? [...editorBodySizeLines(columns, rows, language), tr('native.capacity.retained')].map(value => line(value))
          : [line(tr('native.ui.client.draw.loading_configuration'))]),
        shortcuts(ui, [{ key: 'Q', label: tr("native.ui.client.draw.close") }], columns, ''),
      ],
    });
  const pending = pendingCloseParts(view).some(part => part !== 'source' && part !== 'color');
  const header = (title: string) => chromeRow(ui, line(title, { ...styles.accent, bold: true },
    headerColumns(columns, rows, language, paneColumns)), columns);
  const editorTitle = e.profileDecision ? '* ' + targetLabel(e, language) : tr("native.ui.client.draw.configure_status_line") + (pending ? ' *' : '') +
    (e.baseline.configuration ? ' · ' + targetLabel(e, language) : '');
  if (e.shortcuts.panel) {
    const shortcuts = shortcutPanelView(e.shortcuts, language, columns, rows);
    const shortcutStyle = {
      button: { ...styles.accent, bold: true }, focused: { ...styles.selected, bold: true },
      key: styles.key, hint: styles.muted, text: styles.text,
    };
    const shortcutSpans = (values: NonNullable<typeof shortcuts.body[number]['spans']>) => spanLine(ui, values.map(({ text, kind }) => ({
      text, style: shortcutStyle[kind],
    })), shortcuts.innerWidth);
    const content = shortcuts.toolbar.map(shortcutSpans);
    const drawRow = (row: typeof shortcuts.body[number]) => row.spans ? shortcutSpans(row.spans)
      : line(row, row.kind === 'group' || row.kind === 'review-title' || row.kind === 'review-section' ? { ...styles.accent, bold: true }
        : row.kind === 'columns' ? { ...styles.muted, bold: true }
        : rowStyle(row.selected === true, row.kind !== 'detail' && row.kind !== 'review-note'), shortcuts.innerWidth);
    content.push(...shortcuts.body.map(drawRow));
    if (shortcuts.bottom.length) {
      const gap = shortcuts.bottomOffset - content.length;
      if (gap > 0) content.push(ui.Box({ height: gap, flexShrink: 0, children: [] }));
      content.push(...shortcuts.bottom.map(drawRow));
    }
    const title = [view.resumeFocus ? tr('native.close.resume_keys') : '', tr('shortcuts.title'), capacityNotice].filter(Boolean).join(' · ');
    return ui.Box({ width: columns, height: rows, flexDirection: 'column', overflow: 'hidden', children: [
      header(shortcuts.fullTitle ? editorTitle : tr('native.tabs.settings')),
      section(ui, 'content-region', title, content, columns, rows - 1 - shortcuts.footer.length, shortcuts.framed),
      ...shortcuts.footer.map(row => chromeRow(ui, line(row, styles.muted, columns), columns)),
    ] });
  }
  const labels = EDITOR_PAGES.map(key => tr((columns < 48 ? 'native.tabs.short.' : 'native.tabs.') + key));
  const tabWidth = displayWidth(labels.map((label, i) => String(i + 1) + ' ' + label).join(' · ')) + 2; // Selected tab brackets.
  const layout = editorLayout(view, columns, rows);
  const previewRequest = layout.previewHeight ? editorPreview(e, inner) : null;
  const sampleKey = previewRequest && JSON.stringify([
    previewRequest.scenario, e.explanation?.scope, e.explanation?.id, previewRequest.draft,
  ]);
  const previewKey = previewRequest && previewRequest.width + ':' + sampleKey;
  const resultIsCurrent = view.previewKey === undefined || view.previewKey === previewKey;
  const preview = resultIsCurrent ? view.preview : null;
  if (previewRequest && previewKey && !e.diagnosis &&
      (!e.quick || !e.quick.stale && (e.quick.compare || e.quick.load === 'ready')))
    onSample?.({ ...previewRequest, key: previewKey,
      layoutKey: JSON.stringify([e.page, previewRequest.subject, previewRequest.scope, e.previewWidth]) + sampleKey });
  const inputDisplay = (width: number): EditorLine => {
    const input = view.input;
    if (!input || input.kind === 'category') return { text: '' };
    const value = input.kind === 'search' ? e.listContext(input.scope).search : input.kind === 'numeric' ? e.buffers[input.field] : input.buffer;
    const edit = input.edit?.value === value ? {...input.edit} : textInput(value);
    return inputView(edit, width);
  };
  const selectedPreference = preferenceForKey(view.preferences, e.setting);
  const pickerNotice = !view.input && !e.detail && !e.changeReview ? e.picker?.notice : null;
  const message = view.localized?.message;
  const messageBindings = noticeShortcuts(view);
  const editorMessage = messageBindings.length && message
    ? hintLine(message.key, language, Object.fromEntries(messageBindings.map(key => [key, String(message.params[key])])), message.params)
    : message && message.fallback === view.message && isColorResult(message.key)
      ? (!view.input && colorResultNotice(e, message.key, shortcutContext(view), language)) || ''
      : message?.key === 'editor.readback_project_changed' && message.fallback === view.message && !e.profileDecision
        ? '' : viewMessage(view, 'message');
  const backSteps = view.uncertain ? saveCheckBackSteps(e) : 0;
  const checkRoute = backSteps ? hintLine('editor.save_check_from_editor', language, {
    back: backSteps === 1 ? 'Ctrl+G' : 'Ctrl+G ×' + backSteps, check: 'K',
  }) : null;
  const editingPath = view.input?.kind === 'path' || e.diagnosis?.input && e.diagnosis.cursor === 0 ||
    e.changeReview?.input || e.reuse?.page === 'path' || e.packages?.input && e.packages.editing === 'export_path' ||
    e.profiles?.page === 'form' && e.profiles.fields[e.profiles.field]?.key === 'path' ||
    e.sources?.page === 'form' && ['path', 'cwd', 'executable'].includes(e.sources.fields[e.sources.cursor]?.key ?? '');
  let notice: string | EditorLine = e.review ? editorMessage || importShortcutHelp(e.review, e.shortcuts, language) :
    (view.input?.kind === 'path' && editorMessage) ||
    Object.entries(e.fieldErrors).map(([key, error]) => `${key}: ${renderMessage(e.fieldErrorMessages[key as keyof typeof e.fieldErrorMessages] ?? error ?? '', view.language ?? 'en')}`).join(' · ') ||
    viewMessage(view, 'busy') || checkRoute || viewMessage(view, 'error') ||
    (view.uncertain ? tr('editor.save_unconfirmed') : '') ||
    (!view.input && (e.inDraftView || e.adding || e.sources?.page === 'actions' && !e.changeReview) ? reviewedSaveNotice(e, language) : '') ||
    (pickerNotice ? renderMessage(pickerNotice, view.language) : '') || editorMessage ||
    (e.advanced
      ? viewMessage(view, 'preferencesError') ||
        (selectedPreference?.result ? preferenceLabel(selectedPreference, view.language) + ': ' + preferenceResult(selectedPreference, view.language) : '') ||
        view.preferences.map((p) => p.result ? preferenceLabel(p, view.language) + ': ' + preferenceResult(p, view.language) : '').filter(Boolean).join(' · ')
      : '') || (layout.hostRows ? tr('native.host_applies_separately') : '') || itemDecorationNotice(view) || layoutFormNotice(view) ||
    (editingPath ? tr(columns < 64 ? 'native.path.type_here' : 'native.path.type_here_and_paste') : '');
  const content: RenderElement[] = [];
  let title = '';
  if (view.preferenceReload && selectedPreference) {
    title = tr('native.preference_reload.title');
    notice = '';
    const preference = settingPresentation(view, settingRows(view)).find(row => row.key === e.setting)!;
    const discard = view.preferenceReload.discard;
    content.push(line(preference.label), line((discard ? '  ' : '› ') + tr('ui.exit.keep'), rowStyle(!discard)),
      line((discard ? '› ' : '  ') + tr('native.preference_reload.confirm'), rowStyle(discard)));
    const details = [tr('native.preference_reload.scope'), preference.host?.current ?? '', preference.host?.pending ?? ''].filter(Boolean);
    content.push(...wrapText(details, inner).slice(0, Math.max(0, layout.bodyRows - content.length)).map(value => line(value)));
  } else if (e.changeReview || e.reuse) {
    title = e.changeReview ? changesTitle(e, language) : tr('reuse.' + e.reuse!.kind);
    const manager = e.changeReview ? changesView(e, language, inner, layout.bodyRows)
      : reuseView(e, language, inner, layout.bodyRows, e.shortcuts.hint(shortcutContext(view), 'save'));
    content.push(...manager.map(row => line(row, rowStyle(row.selected === true))));
  } else if (e.packages) {
    title = packageTitle(e.packages, language);
    const error = packageRefreshError(e.packages);
    if (error) notice = renderMessage(error, language);
    else if (e.packages.message) notice = packageNotice(e.packages, language, e.shortcuts);
    else if (packageCanPause(e.packages)) notice ||= tr(e.packages.paused ? 'ui.refresh.paused' : 'ui.refresh.auto');
    const packages = { ...e.packages, input: e.packages.input ? { ...e.packages.input } : null };
    content.push(...packageView(packages, language, inner, layout.bodyRows, e.shortcuts)
      .map(row => line(row, row.heading ? styles.accent : rowStyle(row.selected === true))));
  } else if (e.diagnosis) {
    title = tr('diagnosis.title');
    const page = diagnosisPage(e, view.language ?? 'en', inner, layout.bodyRows - 1);
    content.push(...page.lines.map(row => row.kind ? line(row.text || ' ', itemDetailStyles[row.kind]) : line(row)));
    if (layout.bodyRows > 1) content.push(line(page.summary, styles.muted));
  } else if (e.colors && !e.itemInspection) {
    title = colorsTitle(e, language);
    content.push(...colorsView(e, language, inner, layout.bodyRows).map(row => 'spans' in row
      ? previewLine(ui, row.spans, inner, view.previewBackground ?? 'dark') : line(row, row.selected ? rowStyle(true) : styles.muted)));
  } else if (e.iconPicker) {
    title = tr('icons.choose');
    content.push(...iconPickerView(e, language, inner, layout.bodyRows).map(row => line(row, rowStyle(row.selected))));
  } else if(e.alignmentManager) {
    title=tr('alignment.title');
    content.push(...alignmentsView(e,language,inner,layout.bodyRows).map(row=>line(row,rowStyle(row.selected === true))));
  } else if(e.groupManager) {
    title=groupsTitle(e,language);
    content.push(...groupsView(e,language,inner,layout.bodyRows).map(row=>line(row,rowStyle(row.selected === true))));
  } else if(e.sources) {
    title = sourcesTitle(e, language);
    if (sourceCanPause(e)) notice ||= tr(e.sources.paused ? 'ui.refresh.paused' : 'ui.refresh.auto');
    content.push(...sourcesView(e, language, inner, layout.bodyRows).map(row => line(row,
      row.heading ? { ...styles.accent, bold: true } : rowStyle(row.selected))));
  } else if(e.profiles) {
    title = profilesTitle(e, language);
    content.push(...profilesView(e, language, inner, layout.bodyRows, e.shortcuts.hint(shortcutContext(view), 'save'))
      .map(row=>line(row,rowStyle(row.selected))));
  } else if (e.itemInspection || e.explanation || e.guidanceScroll !== null && e.detail) {
    title = tr(e.itemInspection ? 'component_detail.inspect' : e.explanation ? 'explain.title' : 'guidance.title');
    notice ||= componentDetailPending(e, language);
    const page = componentDetailPage(e, language, inner, layout.bodyRows - 1, undefined, resultIsCurrent);
    // Empty host Text nodes have zero height.
    content.push(...page.rows.map(row => row.text ? line(row.text, itemDetailStyles[row.kind])
      : ui.Box({ height: 1, flexShrink: 0, children: [] })));
    if (page.summary && layout.bodyRows > 1) content.push(line(page.summary, itemDetailStyles.note));
  } else if (e.quick) {
    const quick = e.quick;
    const label = columns < 48 && quick.step === 'scenario'
      ? quick.compare ? 'preview.subject.opening-draft.short' : quick.load === 'ready' ? 'quick.only'
        : quick.load === 'pending' ? 'quick.wait' : 'quick.failed'
      : 'quick.' + quick.step;
    title = (layout.bodyRows < 3 && quickHeading(quick, language, titleColumns)) || tr('quick.title') + ' · ' + tr(label);
    if (columns < 64) notice ||= draftContextLine(view, columns);
    content.push(...quickView(quick, language, inner, layout.bodyRows,
      quickContext(e, language, 'native')).map(row => line(row, row.kind === 'heading'
        ? { ...styles.accent, bold: true } : rowStyle(row.selected, row.kind !== 'detail'))));
  } else if (e.review) {
    const review = e.review;
    const metadata = importReviewHeading(review, language, inner);
    title = metadata && layout.bodyRows <= 2 ? metadata : tr(review.choosing ? 'review.selection_title' : 'review.title');
    if (metadata && layout.bodyRows > 2) content.push(line(metadata, styles.accent));
    const lines = reviewRows(review, language, inner), capacity = importReviewCapacity(review, layout.bodyRows - 1);
    const start = Math.min(review.scroll, Math.max(0, lines.length - capacity));
    content.push(...lines.slice(start, start + capacity).map(row => line(row.text, row.heading
      ? row.section === review.selected ? rowStyle(true) : { ...styles.accent, bold: true }
      : rowStyle(false))));
    content.push(line(`${start + 1}–${Math.min(lines.length, start + capacity)}/${lines.length}`, styles.muted));
  } else if (e.picker?.instances) {
    const { scope, instances: { typeId, selectedId } } = e.picker;
    const choices = e.pickerInstances(scope);
    const window = pageWindow(choices.map(instance => instance.id), selectedId, layout.bodyRows);
    title = tr('composition.picker_instances') + ' · ' + tr(`items.${scope}.${typeId}.label`);
    choices.slice(window.start, window.end).forEach((instance, index) => {
      const selected = instance.id === selectedId;
      const label = `${selected ? '›' : ' '} [${instance.enabled ? 'x' : ' '}] (${window.start + index + 1}) ${instanceName(scope, instance, language)}`;
      content.push(ui.Box({
        key: 'picker-instance-' + scope + ':' + instance.id, flexShrink: 0,
        children: [line(label, rowStyle(selected))],
      }));
    });
  } else if (view.input?.kind === 'category') {
    title = tr('catalog.search.categories');
    const input = view.input, categories = e.categories(input.scope);
    const window = pageWindow(categories, input.selected, layout.categoryCapacity);
    for (const category of categories.slice(window.start, window.end))
      content.push(line(`${input.selected === category ? '› ' : '  '}${tr('catalog.categories.' + category)}`, rowStyle(input.selected === category)));
    content.push(line(`${categories.indexOf(input.selected) + 1}/${categories.length}`, styles.muted));
  } else if (e.page === 'settings' || e.page === 'layout' || e.detail) {
    title = e.page === 'layout' ? layoutTargetCaption(e, language, titleColumns) ?? tr('native.ui.client.draw.layout_fitting')
      : tr('native.ui.client.draw.tool_settings');
    if (e.detail) {
      const prefix = tr('native.ui.client.draw.item_format');
      const item = e.instanceIdentity(e.detail.scope, e.detail.id, language);
      title = prefix + (item ? compactInstanceName(item.name, item.count > 1 ? item.ordinal : undefined,
        titleColumns - displayWidth(prefix)) : e.instanceLabel(e.detail.scope, e.detail.id, language));
    }
    const rawSettings = settingRows(view);
    if (e.page === 'settings' && !e.detail) {
      if (e.advanced) title = columns < 64 ? tr("native.ui.client.draw.claude_preferences") : tr("native.ui.client.draw.tool_settings_claude_preferences");
      if (!view.input) notice ||= settingNotice(rawSettings.find(row => row.key === e.setting), language, inner);
    }
    const settings = settingPresentation(view, rawSettings);
    const window = formWindow(rawSettings, e.setting, layout.formHeight);
    const groupLabels = new Map(rawSettings.map(({ group }, index) => [group, settings[index]!.group]));
    const labelWidth = Math.max(10, Math.min(44, inner - 15,
      Math.max(10, ...settings.map((row) => displayWidth(row.label) + 1))));
    if (layout.tableHeading)
      content.push(line('  ' + column(tr("native.ui.client.draw.option"), labelWidth) + tr("native.ui.client.draw.value"), { ...styles.muted, bold: true }));
    for (const entry of window.lines) {
      if (entry.index === null) {
        content.push(line(sectionDivider(groupLabels.get(entry.group) ?? entry.group, inner), { ...styles.accent, bold: true }));
        continue;
      }
      const row = settings[entry.index]!;
      const editing = (view.input?.kind === 'numeric' && view.input.field === row.key) ||
        (view.input?.kind === 'field' && view.input.key === row.key) ||
        (view.input?.kind === 'path' && row.key === view.input.action + '-file');
      if (layout.hostRows && row.key === e.setting && row.host && !editing) {
        content.push(ui.Box({ key: 'setting-' + row.key, flexShrink: 0,
          children: [line('› ' + row.label, rowStyle(true, row.editable))],
        }));
        continue;
      }
      const field = row.key === 'quick-setup' && displayWidth(row.label) >= labelWidth ? tr('quick.title')
        : compactLayoutField(e, row.key, language, labelWidth - 1)
          ?? compactScopeLabelField(row.key, row.label, language, labelWidth - 1);
      const label = `${e.setting === row.key ? '›' : ' '} ${column(field + ':', labelWidth)}`;
      const valueWidth = Math.max(1, inner - displayWidth(label + ' '));
      const valueSpans = editing ? inputSpans(inputDisplay(valueWidth), valueWidth)
        : row.valueHint ? editorLineSpans(row.valueHint, valueWidth).map(({ text, bold }) => ({ text, style: { bold } }))
          : [{ text: row.value }];
      // Keep a normal cell between the selected label and the caret in an empty field.
      const spans: TextSpan[] = [{ text: label }, { text: ' ', style: editing ? styles.text : undefined }, ...valueSpans];
      const style = rowStyle(e.setting === row.key, row.editable);
      content.push(part(['setting', row.key, spans, inner, style], () => ui.Box({
        key: 'setting-' + row.key, flexShrink: 0,
        children: [spanLine(ui, spans, inner, style)],
      })));
    }
    const host = layout.hostRows ? settings.find(row => row.key === e.setting)?.host : undefined;
    if (host) {
      const pair = [host.current, host.pending].filter(Boolean).join(' · ');
      const values = host.pending && displayWidth(pair) <= inner ? [pair] : [host.current, host.pending];
      const details = [host.reason, ...values.filter(Boolean), host.result].filter(Boolean);
      content.push(...details.slice(0, layout.hostRows).map(value => line(value, styles.muted)));
    }
    const gap = layout.bodyRows - Number(layout.showSummary) - content.length;
    if (gap > 0) content.push(ui.Box({ height: gap, flexShrink: 0, children: [] }));
    if (layout.showSummary) content.push(line(tr("native.ui.client.draw.fields", {value0: settings.length ? window.start + 1 : 0, end: window.end, length: settings.length, page: window.page, pages: window.pages}), styles.muted));
  } else {
    const scope = e.page === 'main' ? 'main' : 'subagent';
    const { category, search, selected } = e.listContext(scope);
    const matches = e.matches(scope), visible = matches.map(result => result.item);
    const current = visible.find(item => item.id === selected);
    const types = e.adding ? e.typeStates(scope) : null;
    const enabled = types ? null : new Set(e.items(scope));
    title = types ? tr('composition.picker') : scope === 'main' ? tr('composition.configured_title')
      : tr('composition.configured_subagents', { state: tr('values.' + (e.draft.display.subagents.enabled ? 'on' : 'off')) });
    const filterLabel = tr('native.ui.client.draw.filter');
    const filterWidth = Math.max(1, inner - displayWidth(filterLabel));
    const filter = view.input?.kind === 'search'
      ? [{ text: filterLabel, style: styles.muted }, ...inputSpans(inputDisplay(filterWidth), filterWidth)]
      : filterLabel + search + '  ';
    content.push(shortcuts(ui, view.input?.kind === 'search' ? [] : [
      {key: e.shortcuts.hint(e.adding ? 'picker' : 'list', 'category'), label: tr('catalog.categories.' + category), short: category === 'all' ? tr('values.all') : clip(tr('catalog.categories.' + category), 8)},
      {key: e.shortcuts.hint(e.adding ? 'picker' : 'list', 'search'), label: tr('native.ui.client.draw.search')},
    ], inner, filter));
    if (layout.tableHeading) content.push(line(tr("native.ui.client.draw.on_item"), { ...styles.muted, bold: true }));
    const window = pageWindow(visible.map(item => item.id), selected, layout.itemCapacity);
    for (const {item, match} of matches.slice(window.start, window.end)) {
      const type = types?.get(item.id);
      const marker = types ? catalogMarker(type) : enabled?.has(item.id) ? 'x' : ' ';
      const active = selected === item.id;
      const key = 'item-' + scope + ':' + item.id;
      content.push(part([
        'item', key, item.type_id, item.custom_label, item.ordinal, match, search, language, inner,
        active, marker, type?.count, type?.enabledCount,
      ], () => ui.Box({
        key, flexShrink: 0,
        children: [spanLine(ui, itemSpans(item, match, search, language, inner, active, marker, type), inner, rowStyle(active))],
      })));
    }
    if (!visible.length) content.push(line(catalogEmptyLine(e, language, view.input?.kind === 'search'), styles.muted));
    const gap = layout.bodyRows - Number(layout.showDetails) - Number(layout.showSummary) - content.length;
    if (gap > 0) content.push(ui.Box({ height: gap, flexShrink: 0, children: [] }));
    if (layout.showDetails) content.push(line(current ? tr('native.item_detail', {detail: tr('items.' + scope + '.' + (current.type_id ?? current.id) + '.description'), examples: current.examples.join(' · ')}) : tr('native.empty_detail'), styles.muted));
    const filteredSummary = search ? searchMatchSummary(e, scope, visible, language) : types ? tr('composition.catalog_enabled', {
      enabled: visible.filter(item => types.get(item.id)?.enabled).length, total: visible.length,
    }) : category !== 'all' ? tr('composition.category_counts', e.categoryCounts(scope)) : '';
    if (layout.showSummary) {
      const pages = window.pages > 1 ? ` · ${window.page}/${window.pages}` : '';
      content.push(line(filteredSummary ? filteredSummary + pages : tr('native.ui.client.draw.enabled', {
        page: window.page, pages: window.pages, length: enabled?.size ?? 0,
      }), styles.muted));
    } else if (!notice) notice = filteredSummary;
  }
  if (capacityNotice) title = capacityNotice + ' · ' + title;
  const previewSection = () => {
    if (!previewRequest) return [];
    const background = view.previewBackground ?? 'dark';
    const diagnostic = diagnosisOutput(e.diagnosis, language, columns - 5, layout.previewRows);
    const { display } = previewRequest.draft;
    const previewStatus = { busy: view.previewKey === undefined ? view.previewBusy : !resultIsCurrent,
      error: viewMessage(view, 'previewError') };
    const sample = diagnostic ?? samplePreview(e, display, preview, language, previewStatus);
    const overflow = !diagnostic && layout.previewRows > 1 && sample.rows.length > layout.previewRows;
    const next = !diagnostic && !view.input && !view.busy && sample.rows.length
      ? previewRowHint(e, preview, language, shortcutContext(view)) : '';
    const caption = diagnostic?.title ?? previewCaption(previewRequest, language, sectionTitleColumns(columns, 'preview-region', layout.framed),
      [overflow ? '' : next, ...previewAppearance(display, background, language, !!e.quick)]);
    const shown = sample.rows.slice(0, overflow ? layout.previewRows - 1 : layout.previewRows);
    const lines = shown.map(row =>
      part(['preview', row, inner, background], () => previewLine(ui, row, inner, background)));
    if (overflow) {
      const more = tr('native.ui.client.draw.more_preview_rows', { value0: sample.rows.length - shown.length });
      lines.push(previewText(ui, next ? next + ' · ' + more : more, inner, background));
    }
    if (!sample.rows.length) lines.push(previewText(ui, sample.empty, inner, background));
    else if (e.quick && layout.previewRows === 3 && columns >= 96 && sample.rows.length === 1) {
      const scope = e.quick.previewScope === 'main' ? 'subagent' : 'main';
      const other = samplePreview(e, display, preview, language, { ...previewStatus, scope });
      lines.push(previewText(ui, secondaryPreviewCaption(previewRequest, scope, language), inner, background));
      lines.push(other.rows[0] ? previewLine(ui, other.rows[0], inner, background) : previewText(ui, other.empty, inner, background));
    } else if (next && !overflow && lines.length < layout.previewRows && !caption.includes(next)) {
      lines.push(previewText(ui, next, inner, background));
    }
    while (lines.length < layout.previewRows) lines.push(previewText(ui, '', inner, background));
    return [section(ui, 'preview-region', caption, lines, columns, layout.previewHeight, layout.framed, true, part)];
  };
  if (view.resumeFocus && !view.busy && !view.uncertain) notice = tr('native.close.resume_keys');
  const focusHint = hintLine('native.ui.client.draw.click_region_for_keys', language, { escape: 'Esc' });
  const shortFocusHint = { text: tr('native.ui.client.draw.click_body_short') };
  const focusForWidth = (width: number) => displayWidth(focusHint.text) <= width ? focusHint : shortFocusHint;
  const hasNotice = Boolean(notice || capacityNotice);
  // Keep both the notice and the click instruction. On narrow panes the numbered tabs suffice.
  const numberedTabs = hasNotice && tabWidth + 3 + displayWidth(shortFocusHint.text) > columns;
  const tabs = tabSpans(labels, e.page, numberedTabs);
  if (hasNotice && !view.resumeFocus) {
    const room = columns - displayWidth(tabs.map(span => span.text).join(''));
    const separator = numberedTabs ? ' ' : ' · ';
    const hint = prependLine(separator, focusForWidth(room - displayWidth(separator)));
    tabs.push(...editorLineSpans(hint, room).map(({ text, bold }) => ({ text, style: bold ? styles.key : styles.muted })));
  }
  return ui.Box({
    width: columns, height: rows, flexDirection: 'column', overflow: 'hidden',
    children: [
      header(editorTitle),
      ...(layout.showTabs ? [part(['tabs', tabs, columns], () => chromeRow(ui, spanLine(ui, tabs, columns), columns))] : []),
      ...(layout.retainedTarget ? [chromeRow(ui, line(layout.retainedTarget, styles.accent), columns)] : []),
      chromeRow(ui, notice ? line(notice, view.error || Object.keys(e.fieldErrors).length ? styles.error : styles.text)
        : line(capacityNotice || focusForWidth(inner), styles.muted), columns),
      section(ui, 'content-region', title, content, columns, layout.bodyHeight, layout.framed, false, part),
      ...previewSection(),
      part(['footer', layout.footer, columns, layout.footerRows], () => ui.Box({
        key: 'shortcut-region', width: columns, height: layout.footerRows,
        backgroundColor: styles.text.backgroundColor,
        flexDirection: 'column', flexShrink: 0,
        children: layout.footer.map((hints) => shortcuts(ui, hints, columns)),
      })),
    ],
  });
}
