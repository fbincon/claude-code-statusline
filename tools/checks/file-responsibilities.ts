import assert from 'node:assert/strict';
import { FILE_ROLES, fileRule, roleRelative, type FileRole } from '@fbincon/statusline-core/config/file-rules';

const HEADING_ANCHOR = '<a id="file-responsibilities"></a>';

/** Both layout paths and the write policy come from the core rules. */
export function checkFileResponsibilityTable(markdown: string): void {
    const sections = markdown.replaceAll('\r\n', '\n').split(HEADING_ANCHOR);
    assert.equal(sections.length, 2, 'Expected one file responsibilities anchor');
    const lines = sections[1]!.trim().split('\n');
    assert.match(lines.shift() ?? '', /^#{1,6} /u, 'Expected a heading after the file responsibilities anchor');
    const end = lines.findIndex(line => /^#{1,6} /u.test(line));
    const section = end === -1 ? lines : lines.slice(0, end);
    const rows = section.filter(line => line.trim().startsWith('|')).map(line => {
        const trimmed = line.trim();
        assert(trimmed.endsWith('|'), 'Invalid file responsibilities table row');
        const row = trimmed.slice(1, -1).split('|').map(cell => cell.trim());
        assert.equal(row.length, 6, 'Each file responsibility row requires five technical columns and a description');
        assert(row.every(Boolean), 'Empty cell in file responsibilities table');
        return row;
    });
    assert(rows.length > 2, 'Missing file responsibilities table');
    assert(rows[1]!.every(cell => /^:?-{3,}:?$/u.test(cell)), 'Invalid file responsibilities table separator');

    const roles = new Set<string>(FILE_ROLES);
    const seen = new Set<string>();
    for (const row of rows.slice(2)) {
        const [role, root, legacy, current, write] = row.slice(0, 5).map(cell => {
            const token = /^`([^`]+)`$/u.exec(cell);
            assert(token, 'Expected an inline code value in a technical column: ' + cell);
            return token[1]!;
        }) as [FileRole, string, string, string, string];
        assert(roles.has(role), 'Unknown file responsibility: ' + role);
        assert(!seen.has(role), 'Duplicate file responsibility: ' + role);
        seen.add(role);
        const rule = fileRule(role);
        assert.equal(root, rule.root, role + ' root differs from the core file rule');
        assert.equal(legacy, roleRelative(role, 'legacy'), role + ' legacy path differs from the core file rule');
        assert.equal(current, roleRelative(role, 'current'), role + ' current path differs from the core file rule');
        assert.equal(write, rule.write, role + ' write policy differs from the core file rule');
    }
    const missing = FILE_ROLES.filter(role => !seen.has(role));
    assert(!missing.length, 'Missing file responsibilities: ' + missing.join(', '));
}
