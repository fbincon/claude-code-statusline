import { estimatedScopedTaskMs, scopedCheckSources, scopedShardSize, scopedTaskBudget, SCOPED_HOSTED_JOB_MS,
    type ScopedSources } from './impact-budget.ts';
import type { ImpactTask } from './impact-plan.ts';

/** Keep check order and split a versioned source family if it cannot fit on its own. */
export function partitionScopedTasks(tasks: readonly ImpactTask[], files: ScopedSources): ImpactTask[] {
    return tasks.flatMap(task => {
        if (estimatedScopedTaskMs(task, files) <= SCOPED_HOSTED_JOB_MS) return [task];

        const partitions: ImpactTask[] = [];
        const nextId = () => partitions.length ? task.id + '-' + (partitions.length + 1) : task.id;
        let partition: ImpactTask = { ...task, checks: [] };
        for (const check of task.checks) {
            const candidate = { ...partition, checks: [...partition.checks, check] };
            if (estimatedScopedTaskMs(candidate, files) <= SCOPED_HOSTED_JOB_MS) {
                partition = candidate;
                continue;
            }
            if (partition.checks.length) partitions.push(partition);
            const single = { ...task, id: nextId(), checks: [check] };
            partition = single;
            if (!('head' in files) || estimatedScopedTaskMs(single, files) <= SCOPED_HOSTED_JOB_MS) continue;
            const size = scopedShardSize(single, files);
            const { selected } = scopedCheckSources(check, files);
            for (let offset = 0; offset < selected.length; offset += size)
                partitions.push({ ...single, id: nextId(), file_range: { offset, count: Math.min(size, selected.length - offset) } });
            partition = { ...task, id: nextId(), checks: [] };
        }
        if (partition.checks.length) partitions.push(partition);
        for (const part of partitions) scopedTaskBudget(part, files);
        return partitions;
    });
}
