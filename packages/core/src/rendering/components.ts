import { adapt, fitIcons, type IconVariant, type Representation } from './fitting.js';
import type { FitObserver } from './trace.js';
import type { DisplayDraft, InstanceDraft, Scope } from '../contracts/ui.js';
import type { RowSeparators } from './palette.js';
import * as layout from './layout.js';
import * as appearance from './appearance.js';
import * as styles from './styles.js';
import * as powerline from './powerline.js';
export interface Cell<T = unknown> extends IconVariant {
    adaptive?: readonly Representation[];
    onAdapt?: (stage: Representation['stage']) => void;
    id: string;
    priority: number;
    semanticGroup?: string | null;
    type?: string;
    spacer?: boolean;
    payload?: T;
    sequence?: false;
    paint?: import('./gradients.js').Paint;
}
export function sameSemanticGroup(first?: string | null, second?: string | null): boolean {
    return Boolean(first) && first === second;
}
type SeparatorComponent = Pick<Cell, 'type' | 'semanticGroup'>;
export function componentSeparator(first: SeparatorComponent, second: SeparatorComponent, [outer, inner]: RowSeparators, scope: Scope): string {
    if (scope === 'subagent' && first.type === 'status' && second.type === 'name') return ' ';
    return sameSemanticGroup(first.semanticGroup, second.semanticGroup) ? inner : outer;
}
export function literal(node: InstanceDraft, config: DisplayDraft, scope: Scope = 'main', truncated?: () => void): string {
    let text = node.text || '';
    if (!text)
        return '';
    const options = node.options;
    if (options.icon)
        text = options.icon + ' ' + text;
    if (options.label)
        text = options.label + ' ' + text;
    if (config.use_colors)
        text = appearance.apply(text, config, 'text', options, scope);
    if (options.max_width !== null) {
        if (layout.displayWidth(text) > options.max_width) truncated?.();
        text = layout.truncateStyled(text, options.max_width);
    }
    return text;
}
export function fitRow<T>(cells: readonly Cell<T>[], columns: number, config: DisplayDraft, join: (side: Cell<T>[]) => string, measure: (text: string) => number = layout.displayWidth, observe?: FitObserver, colors = powerline.cursor(), iconColumns = columns): string {
    if (columns < 1)
        return '';
    const divider = cells.findIndex(cell => cell.spacer), left = (divider < 0 ? cells : cells.slice(0, divider)).filter(cell => cell.text), right = divider < 0 ? [] : cells.slice(divider + 1).filter(cell => cell.text);
    if (!left.length && !right.length)
        return '';
    if (config.powerline.color_mode === 'restart') colors.index = 0;
    const isPowerline = config.separator_style === 'powerline';
    const trialColors = { ...colors, trace: undefined, capture: undefined };
    let padding = true, cap = true;
    const text = (side: Cell<T>[], capture = false) => isPowerline ? powerline.row(side, config, padding, cap, capture ? colors : trialColors, capture) : join(side), occupied = () => measure(text(left)) + measure(text(right));
    if (isPowerline && occupied() > columns)
        padding = false;
    if (isPowerline && occupied() > columns)
        cap = false;
    adapt([...left, ...right], columns, occupied);
    while (left.length + right.length > 1 && occupied() > columns) {
        const ordered = [...left.map((cell, index) => ({ side: left, index, cell })), ...right.map((cell, index) => ({ side: right, index, cell }))];
        let victim = 0;
        for (let i = 1; i < ordered.length; i++)
            if (ordered[i]!.cell.priority <= ordered[victim]!.cell.priority)
                victim = i;
        const row = ordered[victim]!;
        observe?.(row.cell.id,'priority_omitted');
        row.side.splice(row.index, 1);
    }
    if (occupied() > columns) {
        const side = left.length ? left : right;
        observe?.(side[0]!.id,'truncated');
        side[0] = { ...side[0]!, text: side[0]!.adaptive ? '' : layout.truncateStyled(side[0]!.text, columns) };
        delete side[0].iconText;
    }
    const needsSpacer = divider >= 0 && left.some(cell => cell.text) && right.some(cell => cell.text);
    const selected = fitIcons([...left, ...right], iconColumns - Number(needsSpacer),
        values => measure(text(values.slice(0, left.length))) + measure(text(values.slice(left.length))));
    const fittedLeft = selected.slice(0, left.length), fittedRight = selected.slice(left.length);
    const a = text(fittedLeft, true);
    if (divider >= 0) colors.capture?.push({ boundary: true });
    if (isPowerline) powerline.advance(fittedLeft, colors);
    // A spacer divides one physical row; restarting happens once for the whole row.
    const rightConfig = config.powerline.color_mode === 'restart' ? { ...config, powerline: { ...config.powerline, color_mode: 'continuous' as const } } : config;
    const b = isPowerline ? powerline.row(fittedRight, rightConfig, padding, cap, colors, true) : text(fittedRight);
    if (isPowerline) { powerline.advance(fittedRight, colors); if (config.powerline.color_mode === 'restart') colors.index = 0; }
    const gap = divider < 0 ? 0 : Math.max(0, columns - measure(a) - measure(b)), reset = config.use_colors ? styles.RESET : '';
    return layout.ensureReset(a + (gap ? reset + ' '.repeat(gap) : '') + b, reset);
}
