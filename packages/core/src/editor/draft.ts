import type { AlignmentManager } from './alignment-manager.js';
import type { GroupManager } from './group-manager.js';
import { groupScope, reconcileGroups, insertionAfter } from './groups.js';
import type { ExplanationView } from './explanation.js';
import type { SourceManager } from './source-manager.js';
import type { ProfileManager } from './profile-manager.js';
import { projectTargetDecision, type ProfileTargetDecision } from './profile-target.js';
import type { QuickSetup } from './quick-setup.js';
import { t, text, type Language } from '../i18n/messages.js';
import { emptyHistory, remember, snapshot, boundHistory, clone, semantic, type DraftHistory, type PickerPosition } from './history.js';
import { repairStructure, type StructureProposal } from './structure.js';
import { configurationIdentity, openChanges, targetIdentity, type ChangeReview } from './change-review.js';
import { EditorShortcuts } from './shortcut-settings.js';
import type { EditorSurface } from './shortcut-map.js';
import { componentTypes, instanceName, instanceUnit, nodes, newInstance, swapAdjacentUnits, type InstanceIdentity } from './instances.js';
import { layoutAfterReorder, reconcileRows } from './layout-rows.js';
import { BackendError, isDraft } from './backend.js';
import type {
  CatalogItem,
  DescribeResult,
  Draft,
  InstanceDraft,
  ReadResult,
  Scope,
  ConfigTarget,
} from '../contracts/ui.js';
import { NUMERIC_FIELDS, numericValue, numericDiagnostic } from './numeric.js';
import { bestMatch, fields, normalize } from './search.js';
import type { Match } from './search.js';
import type { ReviewState } from './import-review.js';
import type { LocalizedText } from '../i18n/messages.js';
import type { NumericField } from './numeric.js';
export type { NumericField } from './numeric.js';

export const EDITOR_PAGES = ['main', 'subagents', 'layout', 'settings'] as const;
export type Page = typeof EDITOR_PAGES[number];

export function cycleEditorPage(page: Page, reverse = false): Page {
  const offset = reverse ? -1 : 1;
  return EDITOR_PAGES[(EDITOR_PAGES.indexOf(page) + offset + EDITOR_PAGES.length) % EDITOR_PAGES.length]!;
}

/** Copy wire data without sharing editable arrays with the opening snapshot. */
export function copyDraft(draft: Draft): Draft {
  return JSON.parse(JSON.stringify(draft)) as Draft;
}

export function sameDraft(left: Draft, right: Draft): boolean {
  return semantic(left) === semantic(right);
}

export function sharedHostSaved(before: Draft, saved: ReadResult): LocalizedText | null {
  if (semantic(before.host) === semantic(saved.draft.host)) return null;
  if (semantic(before.display) === semantic(saved.draft.display)) return text('settings.shared_host_saved');
  return text('settings.display_and_shared_host_saved', { name: saved.configuration?.profile_name ?? text('profiles.user') });
}

export const isSaveConflict = (code: string): boolean => code === 'configuration_conflict' || code === 'profile_conflict';
export const definitiveSaveRefusal = (code: string): boolean => isSaveConflict(code) || ['invalid_request','invalid_configuration','not_installed','ownership_mismatch','unsupported_protocol','unsupported_operation'].includes(code);
export interface PendingSave {
  draft: Draft; revision: string; target?: ConfigTarget; installation: ReadResult['installation'];
  targetIdentity: string;
}

interface ItemListContext {
  search: string;
  category: string;
  selected: string;
}

interface Picker extends ItemListContext {
  scope: Scope;
  anchor: string;
  changed: string;
  notice: LocalizedText | null;
  instances: { typeId: string; selectedId: string } | null;
}

type PickerActivation =
  | { action: 'add' }
  | { action: 'choose-instance' }
  | { action: 'enable' | 'disable'; instanceId: string };

type CatalogRow = CatalogItem & { type_id?: string; custom_label?: string | null; ordinal?: number };
type ListInstance = Pick<InstanceDraft, 'id' | 'type_id'> & { label: string | null };
type ListDefinition = Pick<CatalogItem, 'id' | 'group' | 'label' | 'description'> & { item: CatalogItem };
interface ListMatch {
  id: string;
  definition: CatalogItem;
  label: string | null;
  ordinal: number | undefined;
  match: Match;
}
interface ListMatches {
  picker: boolean;
  category: string;
  search: string;
  order: string[];
  definitions: ListDefinition[];
  instances: ListInstance[];
  matches: ListMatch[];
}
const listMatches = new WeakMap<Editor, Partial<Record<Scope, ListMatches>>>();

function listLabel(node: InstanceDraft): string | null {
  return node.options.label || (node.type_id === 'text' ? node.text : null);
}

function catalogRow(row: ListMatch): CatalogRow {
  return { ...row.definition, id: row.id, type_id: row.definition.id, custom_label: row.label, ordinal: row.ordinal };
}

/** Pure tool draft. Persistence and host configuration calls live in the hook. */
export class Editor {
  draft: Draft;
  readonly shortcuts: EditorShortcuts;
  reuse: import('./reuse-manager.js').ReuseManager | null = null;
  history: DraftHistory = emptyHistory();
  changeReview: ChangeReview | null = null;
  structureProposal: StructureProposal | null = null;
  numericBefore: Draft | null = null;
  baseline: ReadResult;
  page: Page = 'main';
  previewScenario: import('./preview-settings.js').PreviewScenario = 'normal';
  previewWidth = 'auto';
  previewOffsets: import('./preview-settings.js').PreviewOffsets = {};
  advanced = false;
  picker: Picker | null = null;
  detail: { scope: Scope; id: string } | null = null;
  guidanceScroll: number | null = null;
  itemInspection: import('./component-detail.js').ItemInspection | null = null;
  review: ReviewState | null = null;
  quick: QuickSetup | null = null;
  diagnosis: import('./diagnosis-view.js').DiagnosisView | null = null;
  colors: import('./color-manager.js').ColorManager | null = null;
  iconPicker: import('./icon-picker.js').IconPicker | null = null;
  explanation: ExplanationView | null = null;
  profiles: ProfileManager | null = null;
  profileDecision: ProfileTargetDecision | null = null;
  sourceDraftRegistered = false;
  sourceDraftOwner = 'draft-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  sources: SourceManager | null = null;
  taskViewer: import('./task-viewer.js').TaskViewer | null = null;
  packages: import('./package-manager.js').PackageManager | null = null;
  groupManager: GroupManager | null = null;
  alignmentManager: AlignmentManager | null = null;
  compositionError: LocalizedText = text('composition.invalid');
  transferPaths = { import: 'statusline.json', export: 'statusline-draft.json' };
  pendingTransfer: 'import' | 'export' | null = null;
  setting = 'colors';
  activeNumeric: NumericField | null = null;
  selected: Record<Scope, string>;
  order: Record<Scope, string[]>;
  search: Record<Scope, string> = { main: '', subagent: '' };
  category: Record<Scope, string> = { main: 'all', subagent: 'all' };
  buffers: Record<NumericField, string>;
  fieldErrors: Partial<Record<NumericField, string>> = {};
  fieldErrorMessages: Partial<Record<NumericField, LocalizedText>> = {};
  packageLocked = false;
  saveState: 'idle' | 'pending' | 'unknown' = 'idle';
  pendingSave: PendingSave | null = null;
  mutationGeneration = 0;
  private reviewedSaveRevision: string | null = null;
  private pickerOpening = 0;

  get reviewedSave(): boolean {
    return this.reviewedSaveRevision === this.baseline.revision;
  }

  canMutateDraft(generation = this.mutationGeneration): boolean {
    if (this.packageLocked) { this.compositionError=text('package.ui.editor_locked');return false; }
    if (this.saveState === 'idle' && generation === this.mutationGeneration) return true;
    this.compositionError = text('editor.save_locked');
    return false;
  }
  setSaveState(value: Editor['saveState']): void {
    if (this.saveState !== value) this.mutationGeneration++;
    this.saveState = value;
  }
  beginSave(): PendingSave {
    if (this.profileDecision) throw new BackendError('profile_target_required', text('profiles.resolve_before_save'));
    if (!this.canMutateDraft()) throw new Error('A display save is already unresolved');
    this.reviewedSaveRevision = null;
    const { revision, configuration, installation } = this.baseline;
    this.pendingSave = {
      draft: copyDraft(this.draft), revision, installation: clone(installation),
      targetIdentity: configurationIdentity(configuration),
      ...(configuration && { target: clone(configuration.target) }),
    };
    this.setSaveState('pending');
    return this.pendingSave;
  }
  saveFailed(code: string): void {
    if (code === 'profile_missing' && this.pendingSave?.target?.kind === 'profile') {
      const name = this.baseline.configuration?.profile_name ?? this.pendingSave.target.id;
      this.pendingSave = null;
      this.setSaveState('idle');
      this.retainProfileDraft({ kind: 'deleted', name });
      return;
    }
    const refused = definitiveSaveRefusal(code);
    this.setSaveState(refused ? 'idle' : 'unknown');
    if (refused) this.pendingSave = null;
  }
  missingProfileReadback(code: string): boolean {
    const target = this.pendingSave?.target;
    if (code !== 'profile_missing' || target?.kind !== 'profile') return false;
    const name = this.baseline.configuration?.profile_name ?? target.id;
    this.pendingSave = null;
    this.setSaveState('idle');
    this.retainProfileDraft({ kind: 'deleted', name, unverifiedSave: true });
    return true;
  }
  reconcileSave(current: ReadResult): 'saved' | 'not_committed' | 'conflict' | 'target_changed' {
    const submitted = this.pendingSave;
    if (!submitted) throw new Error('No pending display save');
    const sameTarget = configurationIdentity(current.configuration) === submitted.targetIdentity;
    if (sameTarget && current.installed && semantic(current.installation) === semantic(submitted.installation) &&
        sameDraft(current.draft, submitted.draft)) {
      this.committed(current);
      return 'saved';
    }
    this.pendingSave = null;
    this.setSaveState('idle');
    if (!sameTarget) {
      const decision = projectTargetDecision(this, current);
      if (decision) this.retainProfileDraft({ ...decision,
        receipt: text('profiles.original_save_unverified', { name: decision.name }),
      });
      return 'target_changed';
    }
    return current.revision === submitted.revision ? 'not_committed' : 'conflict';
  }
  saveReadbackMessage(outcome: ReturnType<Editor['reconcileSave']>): LocalizedText {
    if (outcome === 'target_changed' && this.profileDecision?.kind === 'project-changed')
      return text('editor.readback_project_changed');
    return outcome === 'conflict'
      ? text('editor.readback_conflict', { history: this.shortcuts.hint('list', 'history') })
      : text('editor.' + outcome);
  }

  constructor(
    public readonly description: DescribeResult,
    current: ReadResult,
    surface: EditorSurface = 'native',
  ) {
    this.shortcuts = new EditorShortcuts(surface);
    description.catalog.forEach(item => fields(item));
    this.baseline = { ...current, draft: copyDraft(current.draft) };
    this.draft = copyDraft(current.draft);
    this.order = { main: [], subagent: [] };
    this.selected = { main: '', subagent: '' };
    for (const scope of ['main', 'subagent'] as const) {
      this.order[scope] = nodes(this.draft,scope).map(i=>i.id);
      this.selected[scope] = this.order[scope][0] || '';
    }
    this.buffers = {
      padding: String(this.draft.host.padding),
      refresh_interval: String(this.draft.host.refresh_interval),
    };
  }

  private pickerPosition(): PickerPosition | undefined {
    const picker = this.picker;
    return picker ? { opening: this.pickerOpening, anchor: picker.anchor, changed: picker.changed } : undefined;
  }

  private restoreDraft(draft: Draft, options: { pickerPosition?: PickerPosition; preserveDetail?: boolean } = {}): void {
    const detail = options.preserveDetail && !this.picker ? this.detail : null;
    const instance = detail ? this.instance(detail.scope, detail.id) : undefined;
    this.draft = copyDraft(draft);
    for (const scope of ['main', 'subagent'] as const) {
      const order = this.order[scope] = nodes(this.draft, scope).map(node => node.id);
      if (!order.includes(this.selected[scope])) this.selected[scope] = order[0] ?? '';
      if (this.picker?.scope !== scope && this.filtered(scope) && !this.matches(scope, this.selected[scope]).length)
        this.selected[scope] = this.visible(scope)[0]?.id ?? '';
    }
    const picker = this.picker;
    if (picker) {
      // The current query, category and selection belong to the open picker.
      const position = options.pickerPosition;
      if (position?.opening === this.pickerOpening) {
        picker.anchor = position.anchor;
        picker.changed = position.changed;
      }
      const order = this.order[picker.scope];
      if (picker.anchor && !order.includes(picker.anchor)) picker.anchor = this.selected[picker.scope];
      if (picker.changed && !order.includes(picker.changed)) picker.changed = '';
      if (picker.instances) {
        if (this.pickerInstances(picker.scope).length < 2) picker.instances = null;
        else this.selectPickerInstance(picker.scope, picker.instances.selectedId);
      }
    }
    this.buffers = { padding: String(draft.host.padding), refresh_interval: String(draft.host.refresh_interval) };
    this.fieldErrors = {};
    this.fieldErrorMessages = {};
    this.activeNumeric = null;
    // The same catalog type in the same scope has the same form fields.
    this.detail = detail && instance && this.instance(detail.scope, detail.id)?.type_id === instance.type_id ? detail : null;
    this.guidanceScroll = null;
    this.itemInspection = null;
    this.explanation = null;
    this.review = null; this.alignmentManager = null;
  }

  /** The only accepted draft transition; tentative input and candidates stay separate. */
  commitDraft(draft: Draft, label: LocalizedText = text('history.edit')): boolean {
    if (!this.canMutateDraft() || !isDraft(draft)) return false;
    if (semantic(this.draft) === semantic(draft)) return true;
    remember(this.history, this.draft, label, this.pickerPosition());
    this.draft = copyDraft(draft); this.mutationGeneration++;
    for (const scope of ['main', 'subagent'] as const) {
      this.order[scope] = nodes(this.draft, scope).map(n => n.id);
      if (!this.order[scope].includes(this.selected[scope])) this.selected[scope] = this.order[scope][0] ?? '';
    }
    return true;
  }
  replaceDraft(draft: Draft, label: LocalizedText = text('history.replace')): boolean {
    if (!this.commitDraft(draft, label)) return false;
    this.restoreDraft(draft);
    return true;
  }
  undo(redo = false): boolean {
    if (!this.canMutateDraft() || this.numericBefore) return false;
    if (this.picker) this.picker.notice = null;
    const source = redo ? this.history.redo : this.history.undo, target = redo ? this.history.undo : this.history.redo;
    const entry = source.pop();
    if (!entry) {
      this.compositionError = text(redo ? 'history.no_redo' : 'history.no_undo');
      return false;
    }
    target.push(snapshot(this.draft, entry.label, this.pickerPosition())); boundHistory(this.history);
    this.restoreDraft(entry.draft, { pickerPosition: entry.picker, preserveDetail: true }); this.mutationGeneration++;
    this.groupManager = null; this.colors = null; this.iconPicker = null; this.structureProposal = null; this.changeReview = null;
    return true;
  }
  applyStructure(draft: Draft, confirmation?: LocalizedText): boolean {
    if (!this.canMutateDraft()) return false;
    try {
      const proposal = repairStructure(this.draft, draft);
      if (!confirmation && !proposal.repairs.length) return this.commitDraft(proposal.draft, text('history.structure'));
      this.structureProposal = { ...proposal, generation: this.mutationGeneration, target: targetIdentity(this.baseline), confirmation };
      openChanges(this, true); return true;
    } catch (error) {
      this.compositionError = text(error instanceof Error && error.message === 'composition.groups.invalid'
        ? 'composition.groups.invalid' : 'composition.invalid');
      return false;
    }
  }
  acceptProposal(): boolean {
    const proposal = this.structureProposal;
    if (!proposal || !this.canMutateDraft(proposal.generation) || targetIdentity(this.baseline) !== proposal.target || semantic(this.draft) !== semantic(proposal.base)) return false;
    if (!this.commitDraft(proposal.draft, text('history.structure'))) return false;
    const addition = proposal.pickerAddition;
    if (this.picker && addition?.scope === this.picker.scope) this.recordPickerAddition(this.picker, addition.id);
    this.structureProposal = null; this.changeReview = null; this.groupManager = null; this.alignmentManager = null; return true;
  }
  canAdoptRevision(current: ReadResult, generation: number, target: string): boolean {
    return !this.packageLocked && !this.profileDecision && this.saveState === 'idle' &&
      generation === this.mutationGeneration && current.installed &&
      targetIdentity(current) === target && targetIdentity(this.baseline) === target;
  }

  adoptRevision(current: ReadResult, generation: number, target: string): boolean {
    if (!this.canAdoptRevision(current, generation, target)) return false;
    this.baseline = { ...current, draft: copyDraft(current.draft) };
    this.reviewedSaveRevision = current.revision;
    this.mutationGeneration++;
    return true;
  }

  get adding(): boolean { return this.picker !== null; }

  /** A manager, picker or read-only page owns its input until the user leaves it. */
  get inDraftView(): boolean {
    return !this.adding && this.guidanceScroll === null && !this.shortcuts.panel &&
      !(this.changeReview || this.reuse || this.packages || this.taskViewer || this.diagnosis ||
        this.colors || this.iconPicker || this.alignmentManager || this.groupManager || this.sources || this.profiles ||
        this.explanation || this.itemInspection || this.quick || this.review);
  }

  get detailItem(): CatalogItem | undefined {
    if (!this.detail) return undefined;
    const { scope, id } = this.detail;
    // Catalog type IDs and configured instance IDs are independent namespaces.
    return this.picker?.scope === scope ? this.catalog(scope).find(item => item.id === id) : this.definition(scope, id);
  }

  get draftModified(): boolean {
    return (
      !sameDraft(this.draft, this.baseline.draft) ||
      this.buffers.padding !== String(this.draft.host.padding) ||
      this.buffers.refresh_interval !== String(this.draft.host.refresh_interval)
    );
  }

  get modified(): boolean {
    return this.profileDecision !== null || this.draftModified;
  }

  catalog(scope: Scope): CatalogItem[] {
    return this.description.catalog.filter((item) => item.scope === scope);
  }

  items(scope: Scope): string[] {
    return nodes(this.draft,scope).filter(i=>i.enabled).map(i=>i.id);
  }

  typeStates(scope: Scope) { return componentTypes(nodes(this.draft, scope)); }

  categoryCounts(scope: Scope): { configured: number; unconfigured: number } {
    const types = this.typeStates(scope);
    let configured = 0, unconfigured = 0;
    for (const item of this.catalog(scope)) {
      if (item.group !== this.category[scope]) continue;
      const state = types.get(item.id);
      if (state) configured += state.count;
      else unconfigured++;
    }
    return { configured, unconfigured };
  }

  instance(scope: Scope, id: string) { return nodes(this.draft,scope).find(i=>i.id===id); }
  definition(scope: Scope, id: string): CatalogItem | undefined {
    return this.catalog(scope).find(i=>i.id===(this.instance(scope,id)?.type_id ?? id));
  }

  instanceIdentity(scope: Scope, id: string, language: Language = 'en'): InstanceIdentity | undefined {
    const node = this.instance(scope, id);
    if (!node) return undefined;
    const peers = nodes(this.draft, scope).filter(instance => instance.type_id === node.type_id);
    return { id, typeId: node.type_id, scope, name: instanceName(scope, node, language),
      ordinal: peers.indexOf(node) + 1, count: peers.length, enabled: node.enabled };
  }

  instanceLabel(scope: Scope, id: string, language: Language = 'en'): string {
    const instance = this.instanceIdentity(scope, id, language);
    if (!instance) return t(`items.${scope}.${id}.label`, language);
    return instance.count > 1 ? `${instance.name} (${instance.ordinal})` : instance.name;
  }

  visible(scope: Scope): CatalogItem[] { return this.matchedList(scope).map(catalogRow); }

  listContext(scope: Scope): Readonly<ItemListContext> {
    if (this.picker?.scope === scope) return this.picker;
    return { search: this.search[scope], category: this.category[scope], selected: this.selected[scope] };
  }

  selectItem(scope: Scope, id: string): void {
    const picker = this.picker;
    if (picker?.scope === scope) {
      if (picker.selected !== id) {
        picker.notice = null;
        picker.instances = null;
      }
      picker.selected = id;
    } else {
      this.selected[scope] = id;
    }
  }

  private matchedList(scope: Scope): readonly ListMatch[] {
    const picker = this.picker?.scope === scope;
    const { category, search } = this.listContext(scope);
    const order = picker ? [] : this.order[scope];
    const definitions = this.catalog(scope);
    const instances = picker ? [] : nodes(this.draft, scope);
    const cached = listMatches.get(this);
    const current = cached?.[scope];
    // The Editor also exposes mutable drafts and list order. Compare only the values
    // used by matching and ranking, so cursor moves can share the same result.
    if (current && picker === current.picker && category === current.category && search === current.search &&
        order.length === current.order.length && order.every((id, index) => id === current.order[index]) &&
        definitions.length === current.definitions.length && definitions.every((item, index) => {
          const previous = current.definitions[index]!;
          return item === previous.item && item.id === previous.id && item.group === previous.group &&
            item.label === previous.label && item.description === previous.description;
        }) && instances.length === current.instances.length && instances.every((node, index) => {
          const previous = current.instances[index]!;
          return node.id === previous.id && node.type_id === previous.type_id && listLabel(node) === previous.label;
        })) return current.matches;

    const catalog = new Map(definitions.map(item => [item.id, item]));
    const instanceIndex = new Map<string, { node: ListInstance; ordinal: number }>();
    const typeCounts = new Map<string, number>();
    const instanceValues = instances.map(node => ({ id: node.id, type_id: node.type_id, label: listLabel(node) }));
    for (const node of instanceValues) {
      const ordinal = (typeCounts.get(node.type_id) ?? 0) + 1;
      typeCounts.set(node.type_id, ordinal);
      if (!instanceIndex.has(node.id)) instanceIndex.set(node.id, { node, ordinal });
    }
    const searching = normalize(search).characters.length > 0;
    const matches: ListMatch[] = [];
    for (const id of picker ? catalog.keys() : order) {
      const instance = instanceIndex.get(id);
      const definition = catalog.get(instance?.node.type_id ?? id);
      if (!definition || (category !== 'all' && definition.group !== category)) continue;
      const label = instance?.node.label ?? null;
      const match = searching
        ? bestMatch(fields(definition, label), search)
        : { rank: 5, positions: [], text: id, field: 'id' };
      const ordinal = instance && typeCounts.get(instance.node.type_id)! > 1 ? instance.ordinal : undefined;
      if (match) matches.push({ id, definition, label, ordinal, match });
    }
    if (searching) matches.sort((a, b) => a.match.rank - b.match.rank);
    const next = {
      picker, category, search, order: [...order], instances: instanceValues, matches,
      definitions: definitions.map(item => ({ item, id: item.id, group: item.group, label: item.label, description: item.description })),
    };
    if (cached) cached[scope] = next;
    else listMatches.set(this, { [scope]: next });
    return matches;
  }

  matches(scope: Scope, onlyId?: string): { item: CatalogRow; match: Match }[] {
    const matches = this.matchedList(scope);
    return (onlyId === undefined ? matches : matches.filter(row => row.id === onlyId))
      .map(row => ({ item: catalogRow(row), match: { ...row.match, positions: [...row.match.positions] } }));
  }

  openPicker(scope: Scope): void {
    if (this.picker) return;
    const { search, category, selected: anchor } = this.listContext(scope);
    const typeId = this.instance(scope, anchor)?.type_id;
    this.pickerOpening++;
    this.picker = { scope, search, category, selected: '', anchor, changed: '', notice: null, instances: null };
    const visible = this.visible(scope);
    this.picker.selected = visible.find(item => item.id === typeId)?.id ?? visible[0]?.id ?? '';
  }

  closePicker(): void {
    if (!this.picker) return;
    if (this.picker.instances) {
      this.picker.instances = null;
      this.picker.notice = null;
      return;
    }
    const { scope, changed } = this.picker;
    this.picker = null;
    const visible = this.visible(scope).map(item => item.id as string);
    this.selected[scope] = [changed, this.selected[scope]].find(id => visible.includes(id)) ?? visible[0] ?? '';
  }

  pickerInstances(scope: Scope): InstanceDraft[] {
    const picker = this.picker;
    if (picker?.scope !== scope || !picker.instances) return [];
    const { typeId } = picker.instances;
    return nodes(this.draft, scope).filter(instance => instance.type_id === typeId);
  }

  selectPickerInstance(scope: Scope, id: string): void {
    const picker = this.picker;
    if (picker?.scope !== scope || !picker.instances) return;
    const selectedId = this.instance(scope, id)?.type_id === picker.instances.typeId ? id : '';
    if (picker.instances.selectedId !== selectedId) picker.notice = null;
    picker.instances.selectedId = selectedId;
  }

  pickerAction(scope: Scope): PickerActivation['action'] | null {
    return this.pickerActivation(scope)?.action ?? null;
  }

  private pickerActivation(scope: Scope): PickerActivation | null {
    const picker = this.picker;
    if (picker?.scope !== scope || !picker.selected) return null;
    if (picker.instances) {
      const { typeId, selectedId } = picker.instances;
      const instance = this.instance(scope, selectedId);
      return instance?.type_id === typeId ? { action: instance.enabled ? 'disable' : 'enable', instanceId: selectedId } : null;
    }
    const state = this.typeStates(scope).get(picker.selected);
    if (!state) return { action: 'add' };
    if (state.count > 1) return { action: 'choose-instance' };
    return { action: state.enabled ? 'disable' : 'enable', instanceId: state.firstId };
  }

  activatePicker(scope: Scope): void {
    const picker = this.picker;
    if (!picker || this.changeReview) return;
    const activation = this.pickerActivation(scope);
    if (!activation) return;
    if (!this.canMutateDraft()) { picker.notice = this.compositionError; return; }

    if (activation.action === 'add') {
      picker.notice = null;
      if (!this.instanceAction(scope, 'add', picker.selected)) picker.notice = this.compositionError;
    } else if (activation.action === 'choose-instance') {
      picker.instances = { typeId: picker.selected, selectedId: '' };
      picker.notice = null;
    } else if (this.toggle(scope, activation.instanceId)) {
      picker.changed = activation.instanceId;
      picker.notice = text(activation.action === 'enable' ? 'composition.picker_enabled' : 'composition.picker_disabled');
    } else {
      picker.notice = this.compositionError;
    }
  }

  private recordPickerAddition(picker: Picker, id: string): void {
    picker.anchor = id;
    picker.changed = id;
    picker.notice = text('composition.picker_added');
  }

  instanceAction(scope: Scope, action:'add'|'copy'|'remove', typeId?:string): boolean {
    if (!this.canMutateDraft()) return false;
    this.compositionError = text('composition.invalid');
    const draft=copyDraft(this.draft), list=nodes(draft,scope);
    const picker = action === 'add' && this.picker?.scope === scope ? this.picker : null;
    const selected = picker?.anchor ?? this.selected[scope];
    const index=list.findIndex(i=>i.id===selected);
    let next=selected;
    if(action==='remove'){
      if(index<0)return false;
      list.splice(index,1);next=list[Math.min(index,list.length-1)]?.id??'';
    }else{
      if(action==='copy'&&index<0)return false;
      const type = typeId ?? list[index]?.type_id;
      if (!type) return false;
      const node=newInstance(type,list,action==='copy'?list[index]:undefined);
      list.splice(insertionAfter(list, (scope === 'main' ? draft.display : draft.display.subagents).groups, selected),0,node);next=node.id;
    }
    const target = scope === 'main' ? draft.display : draft.display.subagents;
    target.groups = reconcileGroups(target.groups, list);
    if (scope === 'main') draft.display.layout = reconcileRows(draft.display.layout, list);
    if(!this.applyStructure(draft))return false;
    if (this.structureProposal) {
      if (picker) this.structureProposal.pickerAddition = { scope, id: next };
    } else if (picker) {
      this.recordPickerAddition(picker, next);
    } else {
      this.selected[scope] = next;
    }
    return true;
  }

  categories(scope: Scope): string[] {
    return ['all', ...new Set(this.catalog(scope).map(item => item.group))];
  }

  filtered(scope: Scope): boolean {
    const { category, search } = this.listContext(scope);
    return category !== 'all' || normalize(search).characters.length > 0;
  }

  chooseCategory(scope: Scope, category: string): void {
    if (!this.categories(scope).includes(category)) return;
    const picker = this.picker;
    if (picker?.scope === scope) {
      if (picker.category !== category) picker.notice = null;
      picker.category = category;
    } else {
      this.category[scope] = category;
    }
    this.filter(scope, this.listContext(scope).search);
  }

  clearListFilters(scope: Scope): void {
    if (this.picker?.scope === scope) return;
    this.category[scope] = 'all';
    this.filter(scope, '');
  }

  filter(scope: Scope, value: string): void {
    const picker = this.picker;
    if (picker?.scope === scope) {
      if (picker.search !== value) picker.notice = null;
      picker.search = value;
    } else {
      this.search[scope] = value;
    }
    const { selected: id } = this.listContext(scope);
    const matches = this.matchedList(scope), selected = matches.find(result => result.id === id);
    if (!selected || selected.match.rank > matches[0]!.match.rank) {
      this.selectItem(scope, matches[0]?.id ?? '');
    }
  }

  toggle(scope: Scope, id: string): boolean {
    if (!this.canMutateDraft()) return false;
    this.compositionError = text('composition.invalid');
    const draft=copyDraft(this.draft),node=nodes(draft,scope).find(i=>i.id===id);
    if(!node)return false;
    node.enabled=!node.enabled;
    if(!isDraft(draft))return false;
    return this.commitDraft(draft, text('history.edit'));
  }

  move(scope: Scope, delta: -1 | 1): boolean {
    if (!this.canMutateDraft()) return false;
    this.compositionError = text('composition.invalid');
    if (this.adding || this.filtered(scope)) return false;
    const { instances, groups } = groupScope(this.draft.display, scope);
    const selected = instanceUnit(instances, groups, this.selected[scope]);
    if (!selected) return false;
    const neighbor = instances[delta < 0 ? selected.start - 1 : selected.end];
    if (!neighbor) return true; // The arrow is handled at the list edge without changing the draft.
    const adjacent = instanceUnit(instances, groups, neighbor.id)!;
    const [left, right] = delta < 0 ? [adjacent, selected] : [selected, adjacent];
    const draft = copyDraft(this.draft);
    const target = groupScope(draft.display, scope);
    swapAdjacentUnits(target.instances, left, right);
    if (scope === 'main') draft.display.layout = layoutAfterReorder(draft.display.layout, target.instances, target.groups);
    return this.applyStructure(draft);
  }

  setBuffer(field: NumericField, value: string): void {
    if (!this.canMutateDraft()) return;
    this.numericBefore ??= copyDraft(this.draft);
    this.activeNumeric = field;
    this.buffers[field] = value;
    delete this.fieldErrors[field];
    delete this.fieldErrorMessages[field];
  }

  cancelNumeric(field?: NumericField): void {
    if (this.numericBefore) { this.draft = copyDraft(this.numericBefore); this.numericBefore = null; }
    for (const key of field ? [field] : NUMERIC_FIELDS) {
      this.buffers[key] = String(this.draft.host[key]);
      delete this.fieldErrors[key];
      delete this.fieldErrorMessages[key];
    }
    if (!field || this.activeNumeric === field) this.activeNumeric = null;
  }

  acceptNumeric(field?: NumericField, preview = false): boolean {
    if (!this.canMutateDraft()) return false;
    const values: Partial<Record<NumericField, number | 'event'>> = {};
    const fields = field ? [field] : NUMERIC_FIELDS;
    for (const key of fields) {
      delete this.fieldErrors[key];
      delete this.fieldErrorMessages[key];
      const parsed = numericValue(this.description, key, this.buffers[key]);
      if (parsed.error !== undefined) { this.fieldErrors[key] = parsed.error; this.fieldErrorMessages[key] = numericDiagnostic(this.description, key); }
      else values[key] = parsed.value;
    }
    if (fields.some((key) => this.fieldErrors[key])) return false;
    const candidate = copyDraft(this.draft);
    if (values.padding !== undefined) candidate.host.padding = values.padding as number;
    if (values.refresh_interval !== undefined) candidate.host.refresh_interval = values.refresh_interval;
    if (preview) { this.draft = candidate; return true; }
    if (this.numericBefore) this.draft = copyDraft(this.numericBefore);
    this.numericBefore = null;
    if (!this.commitDraft(candidate)) return false;
    this.cancelNumeric(field);
    return true;
  }

  retainProfileDraft(decision: ProfileTargetDecision): void {
    this.profileDecision = decision;
    this.reviewedSaveRevision = null;
    this.structureProposal = null;
    this.changeReview = null;
    this.mutationGeneration++;
  }

  committed(current: ReadResult): void {
    const sameTarget = configurationIdentity(this.baseline.configuration) === configurationIdentity(current.configuration);
    if (this.picker && !sameTarget) this.picker.instances = null;
    this.profileDecision = null;
    this.reviewedSaveRevision = null;
    this.pendingSave=null;this.setSaveState('idle');
    this.numericBefore = null; this.history = emptyHistory(); this.structureProposal = null; this.changeReview = null; this.iconPicker = null;
    this.baseline = { ...current, draft: copyDraft(current.draft) };
    this.restoreDraft(current.draft, { preserveDetail: sameTarget }); this.mutationGeneration++;
    if (this.picker) this.picker.notice = null;
    this.cancelNumeric();
  }

}
