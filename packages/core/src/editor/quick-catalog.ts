/** Presentation order is independent of the versioned preset description. */
export const QUICK_GROUPS = [
  { id: 'daily', ids: ['daily-development', 'powerline-daily', 'light-readable', 'narrow-terminal'] },
  { id: 'agents', ids: ['agent-focus', 'agent-workbench'] },
  { id: 'quota', ids: ['quota-watch', 'quota-cost'] },
  { id: 'inherit', ids: ['minimal', 'developer', 'multi-agent', 'monitoring'] },
  { id: 'examples', ids: ['left-right', 'repeated-metrics'] },
] as const;

export const QUICK_ORDER: readonly string[] = QUICK_GROUPS.flatMap<string>(group => group.ids);

export function quickGroup(id: string) {
  return QUICK_GROUPS.find(group => group.ids.some(value => value === id))!;
}

export function nextGroup(id: string, delta: 1 | -1): string {
  const index = QUICK_GROUPS.indexOf(quickGroup(id));
  return QUICK_GROUPS[(index + delta + QUICK_GROUPS.length) % QUICK_GROUPS.length]!.ids[0];
}
