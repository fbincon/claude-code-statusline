import type { Key } from '@fbincon/statusline-core/terminal/key';

export const MIN_COLUMNS = 64, MIN_ROWS = 18;
const reportRowKeys = new Set(['up', 'down', 'left', 'right', 'pageup', 'pagedown', 'home', 'end', 'j', 'k', 'return', 'enter']);
export const usesReportRows = (event: Key) => !event.text && !event.paste && !event.ctrl && !event.meta && reportRowKeys.has(event.key.toLowerCase());
export interface Panel {
    y: number;
    width: number;
    height: number;
    framed: boolean;
    innerY: number;
    innerX: number;
    innerWidth: number;
    innerHeight: number;
}
export function canvasSize(columns: number, rows: number) {
    return {
        columns: Math.max(1, Math.min(500, Math.trunc(columns))),
        rows: Math.max(1, Math.min(200, Math.trunc(rows))),
    };
}
export function dimensions(columns: number, rows: number, quickSetup = false) {
    const { columns: width, rows: height } = canvasSize(columns, rows);
    const framed = width >= 64 && height >= 20;
    const regularPreviewRows = Math.min(5, Math.max(2, Math.floor((height - 10) / 4)));
    const secondaryPreview = quickSetup && width >= 100 && regularPreviewRows >= 3;
    const previewRows = secondaryPreview ? Math.max(4, regularPreviewRows) : regularPreviewRows;
    const contentY = quickSetup ? 3 : 4;
    const previewHeight = previewRows + (framed ? 2 : 1);
    const contentHeight = Math.max(3, height - contentY - 2 - previewHeight);
    const panel = (y: number, h: number): Panel => ({ y, width, height: h, framed, innerY: y + 1, innerX: framed ? 2 : 1, innerWidth: Math.max(1, width - (framed ? 4 : 2)), innerHeight: Math.max(1, h - (framed ? 2 : 1)) });
    const content = panel(contentY, contentHeight), preview = panel(contentY + contentHeight, previewHeight);
    const report = panel(2, Math.max(3, height - 4));
    return { content, preview, report, secondaryPreview, actionsY: height - 2, helpY: height - 1,
        formHeight: Math.max(1, content.innerHeight - 2),
        listHeight: Math.max(1, content.innerHeight - 3), // Heading, example and summary.
        categoryHeight: Math.max(1, content.innerHeight - 1),
        available: width >= MIN_COLUMNS && height >= MIN_ROWS };
}
