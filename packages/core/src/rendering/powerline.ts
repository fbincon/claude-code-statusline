import type { FitObserver, RenderTrace } from './trace.js';
import type { DisplayDraft, Scope } from '../contracts/ui.js';
import * as styles from './styles.js';
import * as layout from './layout.js';
import { sequence } from './appearance.js';
import { paintGradient, paintGradientUnits, type Paint } from './gradients.js';
import type { GradientDraft } from '../contracts/ui.js';
import { adapt, fitIcons, type IconVariant, type Representation } from './fitting.js';
import { supportsIndicator } from '../editor/indicators.js';

export interface Block extends IconVariant {
    adaptive?: readonly Representation[];
    onAdapt?: (stage: Representation['stage']) => void;
    background_override?: boolean;
    id?: string;
    onContrast?:()=>void;
    prefer_slash_breaks?: boolean;
    sequence?: false;
    continuation?: boolean;
    paint?: Paint;
    background_gradient?: GradientDraft | null;
}
/** Owned by one main or subagent render, never retained between payloads. */
export interface ColorCursor { index: number; scope: Scope; trace?:RenderTrace; capture?: RowChunk[] }
interface Body { text: string; override?: boolean; onContrast?: () => void }
export interface RowChunk { bodies?: Body[]; caps?: boolean; gap?: string; boundary?: boolean }
export type Decoration = 'full' | 'edges' | 'leading' | 'caps' | 'none';
export const cursor = (scope: Scope = 'main',trace?:RenderTrace): ColorCursor => ({ index: 0, scope,trace });
function edge(text: string, last = false): styles.Style {
    const units = layout.styledUnits(text);
    return units.length ? styles.parse(units[last ? units.length - 1 : 0]!.style) : styles.DEFAULT;
}
function separator(left: string, right: string, config: DisplayDraft, start = false): string {
    const shape = config.powerline.separator;
    if (shape === 'none') return '';
    const plain = shape === 'arrow' ? start ? '<' : '>' : shape === 'slash' ? start ? '\\' : '/' : '|';
    if (!config.use_colors) return plain;
    const a = edge(left, true), b = edge(right);
    const source = start ? b : a, target = start ? a : b;
    const solid = config.powerline_glyph === 'powerline' && shape !== 'bar' && source.background !== null && !styles.sameColor(source.background, target.background);
    const glyph = solid ? shape === 'arrow' ? start ? '\ue0b2' : '\ue0b0' : start ? '\ue0ba' : '\ue0b8' : plain;
    return styles.serialize({ bold: false, foreground: solid ? source.background : source.foreground, background: solid ? target.background : b.background }) + glyph + styles.RESET;
}
function padding(config: DisplayDraft, decoration: Decoration) {
    const { padding } = config.powerline;
    const padded = decoration === 'full' || decoration === 'edges';
    return {
        left: (padded || decoration === 'leading') && (padding === 'left' || padding === 'both'),
        right: padded && (padding === 'right' || padding === 'both'),
        inner: decoration === 'full',
    };
}
function measuredText(blocks: readonly Pick<Block, 'text'>[], config: DisplayDraft, decoration: Decoration): string {
    const visible = blocks.filter(block => block.text);
    if (!visible.length) return '';
    const spaces = padding(config, decoration);
    // Every divider occupies one cell. Measure the joined body so adjacent blocks
    // without a divider or padding can form one grapheme.
    const divider = config.powerline.separator === 'none' ? '' : '|';
    const join = (spaces.inner && spaces.right ? ' ' : '') + divider + (spaces.inner && spaces.left ? ' ' : '');
    const head = decoration !== 'none' && config.powerline.start_cap ? divider : '';
    const tail = decoration !== 'none' && config.powerline.end_cap ? divider : '';
    const text = visible.map(block => block.text).join(join);
    return head + (spaces.left ? ' ' : '') + text + (spaces.right ? ' ' : '') + tail;
}
export function width(blocks: readonly Pick<Block, 'text'>[], config: DisplayDraft, decoration: Decoration = 'full'): number {
    return layout.displayWidth(measuredText(blocks, config, decoration));
}

export function sectionWidth(sections: readonly (readonly Pick<Block, 'text'>[])[], config: DisplayDraft,
    decoration: Decoration, reserveSpacer = false): number {
    if (sections.length === 1) return width(sections[0]!, config, decoration);
    const text = sections.map(blocks => measuredText(blocks, config, decoration)).filter(Boolean);
    const occupied = text.reduce((sum, side) => sum + layout.displayWidth(side), 0);
    // A spacer with no free cells can join a grapheme across its sides.
    const needsSpacer = text.length > 1 && (reserveSpacer || layout.displayWidth(text.join('')) > occupied);
    return occupied + Number(needsSpacer);
}

/** The label can use spare space on the first row after bodies and decorations are fitted. */
export function prefixFits(prefix: Block, left: readonly Pick<Block, 'text'>[], columns: number, config: DisplayDraft,
    decoration: Decoration, right: readonly Pick<Block, 'text'>[] = []): boolean {
    if (!left.some(block => layout.strip(block.text).trim()) && !right.some(block => layout.strip(block.text).trim())) return false;
    return sectionWidth([[prefix, ...left], right], config, decoration, right.some(block => block.text)) <= columns;
}

/** Restore configurable spacing after fitting. A single surviving block may need more of the row. */
export function fittingDecoration(columns: number, occupied: (decoration: Decoration) => number): Decoration {
    if (occupied('full') <= columns) return 'full';
    if (occupied('edges') <= columns) return 'edges';
    if (occupied('leading') <= columns) return 'leading';
    if (occupied('caps') <= columns) return 'caps';
    return 'none';
}

function bodyColumns(columns: number, config: DisplayDraft, decoration: Decoration): number {
    return columns - width([{ text: 'x' }], config, decoration) + 1;
}

/** Once only one body remains, make space for its complete value or a legible truncation. */
export function fitOnlyBlock(block: Block, columns: number, config: DisplayDraft, scope: Scope, observe?: FitObserver): void {
    const size = layout.displayWidth(block.text);
    // A missing last space need not cost a character or shift the first icon.
    if (size <= bodyColumns(columns, config, 'leading')) return;
    const nodes = scope === 'main' ? config.instances : config.subagents.instances;
    const type = nodes.find(node => node.id === block.id)?.type_id;
    const first = layout.styledUnits(block.text).find(unit => unit.width > 0)?.width ?? 0;
    const minimum = Math.min(size, columns, first + 1);
    // Below a grapheme plus ellipsis, use the space for a short value before restoring its edges.
    const tiny = bodyColumns(columns, config, 'edges') < minimum;
    const wholeValue = block.adaptive || (size <= columns && (tiny || (type && supportsIndicator(scope, type))));
    const required = wholeValue ? size : minimum;
    const decoration = fittingDecoration(columns, mode => required + columns - bodyColumns(columns, config, mode));
    const budget = bodyColumns(columns, config, decoration);
    if (size <= budget) return;
    block.text = block.adaptive ? '' : layout.truncateStyled(block.text, budget);
    delete block.iconText;
    if (block.id) observe?.(block.id, block.text ? 'truncated' : 'width_omitted');
}

/** Adapt and omit with both outer edges in the budget, then select the final decoration. */
export function fitSections<T extends Block>(values: readonly (readonly T[])[], columns: number, config: DisplayDraft, scope: Scope, observe?: FitObserver) {
    const sections = values.map(section => section.filter(block => block.text).map(block => ({ ...block })));
    const occupied = (decoration: Decoration) => sectionWidth(sections, config, decoration);
    let decoration: Decoration = 'full';
    if (occupied('full') > columns) {
        const compact = () => occupied('edges');
        adapt(sections.flat(), columns, compact);
        while (compact() > columns) {
            const candidates = sections.flatMap(section => section.map((block, index) => ({ block, index, section })));
            if (candidates.length < 2) {
                if (candidates[0]) fitOnlyBlock(candidates[0].block, columns, config, scope, observe);
                break;
            }
            const victim = candidates.reduce((a, b) => (a.block.priority ?? 50) < (b.block.priority ?? 50) ? a : b);
            if (victim.block.id) observe?.(victim.block.id, 'priority_omitted');
            victim.section.splice(victim.index, 1);
        }
        decoration = fittingDecoration(columns, occupied);
    }
    return { sections: sections.map(section => section.filter(block => block.text)), decoration };
}

function compose(bodies: readonly Body[], config: DisplayDraft, caps: boolean): string {
    if (!bodies.length) return '';
    const first = bodies[0]!.text;
    const output = [(caps && config.powerline.start_cap ? separator('', first, config, true) : '') + first];
    let previous = first;
    for (const { text } of bodies.slice(1)) {
        output.push(separator(previous, text, config) + text);
        previous = text;
    }
    if (caps && config.powerline.end_cap) output.push(separator(previous, '', config));
    return output.join('');
}

/** Pure drawing; measuring a candidate must not advance its color cursor. */
export function row(blocks: readonly Block[], config: DisplayDraft, decoration: Decoration = 'full', colors = cursor(), capture = false): string {
    const visible = blocks.filter(block => block.text);
    if (!visible.length) return '';
    const spaces = padding(config, decoration);
    const caps = decoration !== 'none';
    const reset = config.use_colors ? styles.RESET : '';
    const nodes = colors.scope === 'main' ? config.instances : config.subagents.instances;
    let index = config.powerline.color_mode === 'restart' ? 0 : colors.index;
    const bodies = visible.map((block, position): Body => {
        const continued = block.continuation && config.powerline.color_mode === 'continuous';
        let text = block.id && block.sequence !== false ? sequence(block.text, config, block.id, colors.scope, continued ? index - 1 : index++) : block.text;
        text = block.paint?.(text) ?? text;
        const pad = (last: boolean) => (config.use_colors ? styles.serialize(edge(text, last)) : '') + ' ' + reset;
        const left = spaces.left && (spaces.inner || position === 0) ? pad(false) : '';
        const right = spaces.right && (spaces.inner || position === visible.length - 1) ? pad(true) : '';
        const body = left + (config.use_colors ? text : layout.withoutColors(text)) + right;
        if (!config.use_colors) return { text: body };
        const node = block.id ? nodes.find(node => node.id === block.id) : undefined;
        const gradient = block.background_gradient ?? node?.options.background_gradient;
        const onContrast = block.onContrast ?? (block.id ? () => colors.trace?.style(colors.scope, block.id!, 'contrast_protected') : undefined);
        return {
            text: paintGradient(body, gradient, 'background', config, onContrast),
            override: block.background_override ?? Boolean(node && node.options.background !== null || gradient),
            onContrast,
        };
    });
    if (config.powerline.row_background_gradient && config.use_colors) {
        const chunk = { bodies, caps };
        if (capture) colors.capture?.push(chunk);
        return finishRow([chunk], config);
    }
    return layout.ensureReset(compose(bodies, config, caps), reset);
}
/** Paint only final bodies. Alignment gaps consume no gradient cells; spacers restart it. */
export function finishRow(chunks: readonly RowChunk[], config: DisplayDraft): string {
    const copy = chunks.map(chunk => ({ ...chunk, bodies: chunk.bodies?.map(body => ({ ...body })) }));
    let run: Body[] = [];
    const paint = () => {
        if (!run.length) return;
        const units = run.map(body => layout.styledUnits(body.text));
        const gradient = config.powerline.row_background_gradient;
        if (gradient) {
            let owner = 0;
            let end = units[0]!.length;
            // Preserve block boundaries while painting. A grapheme must not move
            // across the separator that will be drawn between two bodies.
            const painted = paintGradientUnits(units.flat(), gradient, 'background', config, index => {
                while (index >= end) end += units[++owner]!.length;
                run[owner]!.onContrast?.();
            }, true);
            let start = 0;
            run.forEach((body, i) => {
                const end = start + units[i]!.length;
                body.text = layout.renderStyledUnits(painted.slice(start, end));
                start = end;
            });
        }
        run = [];
    };
    for (const chunk of copy) {
        if (chunk.boundary) paint();
        for (const body of chunk.bodies ?? []) { if (body.override) paint(); else run.push(body); }
    }
    paint();
    const output = copy.map(chunk => chunk.bodies ? compose(chunk.bodies, config, !!chunk.caps) : chunk.gap ?? '').join('');
    return output ? layout.ensureReset(output, config.use_colors ? styles.RESET : '') : '';
}
export function advance(blocks: readonly Block[], colors: ColorCursor): void {
    colors.index += blocks.filter(block => block.text && block.id && block.sequence !== false && !block.continuation).length;
}
export function fit(values: readonly Block[], columns: number, config: DisplayDraft, observe?: FitObserver, colors = cursor(), iconColumns = columns, prefix?: Block): string {
    if (columns < 1) return '';
    const { sections: [blocks], decoration } = fitSections([values], columns, config, colors.scope, observe);
    const selected = fitIcons(blocks!, iconColumns, candidates => width(candidates, config, decoration));
    const decorated = prefix && prefixFits(prefix, selected, Math.min(columns, iconColumns), config, decoration) ? [prefix, ...selected] : selected;
    const text = row(decorated, config, decoration, colors, true);
    advance(selected, colors);
    return text;
}
export function wrap(blocks: readonly Block[], columns: number, config: DisplayDraft, colors = cursor(), iconColumns = columns, prefix?: Block): string[] {
    if (columns < 1) return [];
    const result: string[] = [];
    let current: Block[] = [];
    const prefixColumns = Math.min(columns, iconColumns);
    const preferred = fittingDecoration(columns, mode => width([{ text: columns === 1 ? 'x' : 'xx' }], config, mode));
    const emit = (values: Block[]) => {
        const decoration = fittingDecoration(columns, mode => width(values, config, mode));
        const selected = fitIcons(values, iconColumns, candidates => width(candidates, config, decoration));
        const text = row(selected, config, decoration, colors, true);
        if (text) result.push(text);
        advance(selected, colors);
    };
    for (const original of blocks.filter(b => b.text)) {
        let block = { ...original };
        if (block.adaptive) {
            adapt([block], columns, () => width([block], config, preferred));
            if (width([block], config, 'none') > columns) continue;
        }
        if (!result.length && !current.length && prefix) {
            const [first] = fitIcons([block], prefixColumns, choices => width(choices, config));
            if (prefixFits(prefix, [first!], prefixColumns, config, 'full')) {
                block = { ...first!, iconText: undefined };
                current.push(prefix);
            }
        }
        const budget = current[0] === prefix ? prefixColumns : columns;
        if (current.length && width([...current, block], config, preferred) > budget) {
            emit(current);
            current = [];
        }
        if (!block.adaptive && width([block], config, preferred) > columns) {
            const chunks = layout.splitAnsiText(block.text, bodyColumns(columns, config, preferred), block.prefer_slash_breaks);
            delete block.iconText;
            chunks.slice(0, -1).forEach((chunk, index) => emit([{ ...block, text: chunk, continuation: index > 0 }]));
            current = [{ ...block, text: chunks.at(-1)!, continuation: chunks.length > 1 }];
        } else current.push(block);
    }
    if (current.length) emit(current);
    return result;
}
