import type { TextInput } from './editor/text-input.ts';
import type { Editor } from './editor/draft.ts';
import type { Draft, Scope, PreviewResult } from './generated-contracts.ts';
import type { PreviewScenario } from './editor/preview-settings.ts';
import type { Preference } from './preferences.ts';
import type { PreviewBackground } from './preview-preferences.ts';
import type { Language, LocalizedText } from './i18n/index.ts';
import type { MessageSlot } from './i18n/messages.ts';
import { t } from './i18n/index.ts';
import { draw } from '../ui/client/draw.ts';
import { CapacityError, frameElements, frameTree, withinBudget } from '../ui/frame.ts';
import type { Frame, FrameParts } from '../ui/frame.ts';

export type InputMode = (
  | { kind: 'search'; scope: Scope; original: string; selected: string }
  | { kind: 'category'; scope: Scope; selected: string }
  | { kind: 'field'; key: string; buffer: string; original?: string }
  | { kind: 'path'; action: 'import' | 'export'; buffer: string }
  | { kind: 'numeric'; field: 'padding' | 'refresh_interval' }
) & { edit?: TextInput } | null;

export interface View {
  language?: Language;
  localized?: Partial<Record<MessageSlot, LocalizedText>>;
  previewBackground?: PreviewBackground;
  settingFocus?: { layout?: string; settings?: string; beforeHost?: string };
  editor: Editor | null;
  input: InputMode;
  preview: PreviewResult | null;
  previewKey?: string | null;
  resumeFocus?: boolean;
  preferences: Preference[];
  preferenceReload?: { id: string; discard: boolean };
  preferencesError: string;
  error: string;
  previewError: string;
  previewBusy: boolean;
  message: string;
  busy: string;
  uncertain: boolean;
}

/** Private host-to-Client presentation contract; unrelated to the backend protocol. */
export interface ClientProps {
  epoch: number;
  ack: number;
  generation: number;
  columns: number;
  rows: number;
  displayColumns: number;
  displayRows: number;
  language: Language;
  busy: boolean;
  frame: Frame;
}

export interface SampleRequest {
  key: string;
  layoutKey: string;
  draft: Draft;
  width: number;
  scenario: PreviewScenario;
}

// Only a successful, fitted projection can supply parts to the next draw.
const lastParts = new WeakMap<View, FrameParts>();

export function clientProjection(
  view: View, epoch: number, ack: number, generation: number, columns: number, rows: number,
  paneColumns = columns, ceiling?: { columns: number; rows: number },
): { props: ClientProps; sample: SampleRequest | null } {
  let width = Math.max(2, Math.min(10000, columns, ceiling?.columns ?? columns));
  let height = Math.max(0, Math.min(10000, rows, ceiling?.rows ?? rows));
  for (;;) {
    try {
      const { elements, frame, part, parts } = frameElements(lastParts.get(view));
      const reduced = width !== columns || height !== rows;
      let sample: SampleRequest | null = null;
      draw(elements, view, width, height, reduced ? t('native.capacity.reduced', view.language ?? 'en', {columns: width, rows: height}) : '',
        paneColumns, request => { sample = request; }, part);
      const result: ClientProps = { epoch, ack, generation, columns, rows, displayColumns: width, displayRows: height, language: view.language ?? 'en', busy: !!view.busy, frame };
      if (withinBudget(result) && withinBudget(frameTree(frame))) {
        lastParts.set(view, parts);
        return { props: result, sample };
      }
    } catch (error) {
      if (!(error instanceof CapacityError)) throw error;
    }
    if (height > 12) height = Math.max(12, Math.floor(height * 0.75));
    else if (width > 32) width = Math.max(32, Math.floor(width * 0.75));
    else throw new CapacityError();
  }
}

export function clientProps(view: View, epoch: number, ack: number, generation: number, columns: number, rows: number, paneColumns = columns): ClientProps {
  return clientProjection(view, epoch, ack, generation, columns, rows, paneColumns).props;
}
