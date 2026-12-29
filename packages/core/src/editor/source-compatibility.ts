import type { InstanceDraft, SourceContext, SourceDefinition, SourceJob } from '../contracts/ui.js';

export function sameContext(a: SourceContext, b: SourceContext): boolean {
  return (['project', 'session', 'agent', 'branch', 'head'] as const).every(key => a[key] === b[key]);
}

export function sourceContextFields(source: SourceDefinition): Record<keyof SourceContext, boolean> {
  const inputs = Object.values(source.settings.input ?? {});
  const git = source.kind === 'github';
  return {
    project: source.scope.project !== null || git || inputs.some(key => ['project', 'branch', 'head'].includes(key)),
    session: source.scope.session !== null || inputs.includes('session') || inputs.includes('agent'),
    agent: source.scope.agent !== null || inputs.includes('agent'),
    branch: git || inputs.includes('branch'),
    head: git || inputs.includes('head'),
  };
}

/** Cache only declared scope and supplied input identities. */
export function observationContext(source: SourceDefinition, actual: SourceContext): SourceContext {
  const fields = sourceContextFields(source);
  return {
    project: fields.project ? actual.project : null,
    session: fields.session ? actual.session : null,
    agent: fields.agent ? actual.agent : null,
    branch: fields.branch ? actual.branch : null,
    head: fields.head ? actual.head : null,
  };
}

export function applicableJob(job: SourceJob, source: SourceDefinition, context: SourceContext): boolean {
  return job.source_id === source.id && job.source_revision === source.revision &&
    sameContext(job.context, observationContext(source, context));
}

export function latestSourceJob(jobs: readonly SourceJob[], source: SourceDefinition, context: SourceContext): SourceJob | null {
  let latest: SourceJob | null = null;
  for (const job of jobs) {
    if (applicableJob(job, source, context) && (!latest || Date.parse(job.started_at) >= Date.parse(latest.started_at)))
      latest = job;
  }
  return latest;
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
