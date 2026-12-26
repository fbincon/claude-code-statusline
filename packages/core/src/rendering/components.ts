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
export function fitRow<T>(cells: readonly Cell<T>[], columns: number, config: DisplayDraft, join: (side: Cell<T>[]) => string,
    measure: (text: string) => number = layout.displayWidth, observe?: FitObserver, colors = powerline.cursor(), iconColumns = columns,
    prefix?: powerline.Block, separator = ''): string {
    if (columns < 1)
        return '';
    const divider = cells.findIndex(cell => cell.spacer);
    let left = (divider < 0 ? cells : cells.slice(0, divider)).filter(cell => cell.text);
    let right = divider < 0 ? [] : cells.slice(divider + 1).filter(cell => cell.text);
    if (!left.length && !right.length)
        return '';
    if (config.powerline.color_mode === 'restart') colors.index = 0;
    const isPowerline = config.separator_style === 'powerline';
    let decoration: powerline.Decoration = 'full';
    if (isPowerline) {
        const fitted = powerline.fitSections([left, right], columns, config, colors.scope, observe);
        left = fitted.sections[0]!;
        right = fitted.sections[1]!;
        decoration = fitted.decoration;
    } else {
        const occupied = () => measure(join(left)) + measure(join(right));
        adapt([...left, ...right], columns, occupied);
        while (left.length + right.length > 1 && occupied() > columns) {
            const ordered = [
                ...left.map((cell, index) => ({ side: left, index, cell })),
                ...right.map((cell, index) => ({ side: right, index, cell })),
            ];
            const victim = ordered.reduce((a, b) => a.cell.priority < b.cell.priority ? a : b);
            observe?.(victim.cell.id, 'priority_omitted');
            victim.side.splice(victim.index, 1);
        }
        if (occupied() > columns) {
            const side = left.length ? left : right;
            const cell = side[0]!;
            observe?.(cell.id, 'truncated');
            side[0] = { ...cell, text: cell.adaptive ? '' : layout.truncateStyled(cell.text, columns) };
            delete side[0].iconText;
        }
    }
    const needsSpacer = divider >= 0 && left.some(cell => cell.text) && right.some(cell => cell.text);
    const selected = fitIcons([...left, ...right], iconColumns, values => {
        const a = values.slice(0, left.length), b = values.slice(left.length);
        return isPowerline ? powerline.sectionWidth([a, b], config, decoration, needsSpacer)
            : measure(join(a)) + measure(join(b)) + Number(needsSpacer);
    });
    const fittedLeft = selected.slice(0, left.length), fittedRight = selected.slice(left.length);
    const decorated = isPowerline && prefix && powerline.prefixFits(prefix, fittedLeft, Math.min(columns, iconColumns), config, decoration, fittedRight)
        ? [prefix, ...fittedLeft] : fittedLeft;
    let a = isPowerline ? powerline.row(decorated, config, decoration, colors, true) : join(fittedLeft);
    if (divider >= 0) colors.capture?.push({ boundary: true });
    if (isPowerline) powerline.advance(fittedLeft, colors);
    // A spacer divides one physical row; restarting happens once for the whole row.
    const rightConfig = config.powerline.color_mode === 'restart' ? { ...config, powerline: { ...config.powerline, color_mode: 'continuous' as const } } : config;
    const b = isPowerline ? powerline.row(fittedRight, rightConfig, decoration, colors, true) : join(fittedRight);
    if (isPowerline) { powerline.advance(fittedRight, colors); if (config.powerline.color_mode === 'restart') colors.index = 0; }
    else a = layout.withRowPrefix(a, prefix?.text, separator, Math.min(columns, iconColumns), b);
    if (isPowerline && !a && !b) return '';
    const gap = divider < 0 ? 0 : Math.max(0, columns - measure(a) - measure(b)), reset = config.use_colors ? styles.RESET : '';
    return layout.ensureReset(a + (gap ? reset + ' '.repeat(gap) : '') + b, reset);
}
