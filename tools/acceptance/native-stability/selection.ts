/** Select only the single reviewed 20-second preference-conflict scenario.
 * Other tests may be registered inside loops or conditional blocks. */
import assert from 'node:assert/strict';
import ts from 'typescript';

export const STABILITY_SCENARIO = 'changed host kinds and choices are refused per row while independent rows apply';

export function stabilitySource(original: string): string {
    const parsed = ts.createSourceFile('advanced.test.ts', original, ts.ScriptTarget.Latest, true);
    const selected = parsed.statements.filter(statement => {
        if (ts.isImportDeclaration(statement)) return true;
        if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return false;
        const { expression, arguments: [title] } = statement.expression;
        return ts.isIdentifier(expression) && expression.text === 'test'
            && !!title && ts.isStringLiteral(title) && title.text === STABILITY_SCENARIO;
    });
    assert.equal(selected.filter(ts.isExpressionStatement).length, 1, 'Expected exactly one stability scenario');
    return selected.map(statement => original.slice(statement.getFullStart(), statement.end)).join('\n');
}
