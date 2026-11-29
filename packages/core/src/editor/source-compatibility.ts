import type { InstanceDraft, SourceContext, SourceDefinition } from '../contracts/ui.js';

export function sameContext(a: SourceContext, b: SourceContext): boolean {
  return (['project', 'session', 'agent', 'branch', 'head'] as const).every(key => a[key] === b[key]);
}

/** Cache only declared scope and supplied input identities. */
export function observationContext(source: SourceDefinition, actual: SourceContext): SourceContext {
  const inputs = Object.values(source.settings.input ?? {});
  const git = source.kind === 'github';
  return {
    project: source.scope.project !== null || git || inputs.some(key => ['project', 'branch', 'head'].includes(key)) ? actual.project : null,
    session: source.scope.session !== null || inputs.includes('session') || inputs.includes('agent') ? actual.session : null,
    agent: source.scope.agent !== null || inputs.includes('agent') ? actual.agent : null,
    branch: git || inputs.includes('branch') ? actual.branch : null,
    head: git || inputs.includes('head') ? actual.head : null,
  };
}

export function compatibleSourceType(node: InstanceDraft, source: SourceDefinition): boolean {
  return node.type_id === 'external-value' ? source.kind === 'json' || source.kind === 'command'
    : source.kind === 'github' && (node.type_id === 'github-pr' || node.type_id === 'github-ci');
}

export function sourceScopeMismatches(source: SourceDefinition, context: SourceContext | null) {
  return (['project', 'session', 'agent'] as const).filter(key => source.scope[key] !== null && source.scope[key] !== context?.[key]);
}

/** Matching a local source never authorizes it or collects an observation. */
export function compatibleSource(node: InstanceDraft, source: SourceDefinition, context: SourceContext | null): boolean {
  return compatibleSourceType(node, source) && !sourceScopeMismatches(source, context).length;
}
