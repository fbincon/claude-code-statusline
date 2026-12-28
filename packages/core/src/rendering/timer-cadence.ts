import { int } from '../runtime/values.js';
import type { Turn } from '../runtime/tasks/model.js';
import { trusted, type Sample } from '../timing/sample.js';
import { StatusTimer, taskElapsed } from '../timing/timer.js';

export const TIMER_JITTER_MS = 250;
const SECOND = 1_000_000_000n, TOLERANCE = BigInt(TIMER_JITTER_MS) * 1_000_000n;
const WINDOWS_TICK_NS = 16_000_000n;
type Clock = 'total' | 'active';
interface Reading {
    prompt: string;
    start: bigint;
    phase: string;
    origin: bigint;
    sample: Sample;
    wallOnly: boolean;
    seconds: bigint;
}

const nearSecond = (elapsed: bigint) => elapsed >= SECOND - TOLERANCE && elapsed <= SECOND + TOLERANCE;

function continuous(old: Reading, now: Sample, wallOnly: boolean): boolean {
    if (old.wallOnly !== wallOnly || old.sample.boot_ns === null || now.boot_ns === null || !trusted(old.sample, now))
        return false;
    const interval = now.boot_ns - old.sample.boot_ns;
    if (!nearSecond(interval)) return false;
    if (!wallOnly) return true;
    // A transcript timestamp has no boot reading. Compare the two real sample
    // intervals within one Windows tick before using a wall-clock boundary.
    // https://learn.microsoft.com/windows/win32/api/sysinfoapi/nf-sysinfoapi-gettickcount64
    const wall = now.wall_ns - old.sample.wall_ns;
    const drift = wall - interval;
    return nearSecond(wall) && drift >= -WINDOWS_TICK_NS && drift <= WINDOWS_TICK_NS;
}

/** Keep at most two presentation readings per session. For example, successive
 * samples at 2.98, 4.03 and 4.99 seconds can show 2, 3, 4. Never show a
 * second before it elapsed, correct a real gap or change stored accounting. */
export class TimerCadence {
    private previous: Partial<Record<Clock, Reading>> = {};
    private frame: Partial<Record<Clock, Reading>> = {};

    begin(): void { this.frame = {}; }
    delivered(): void { this.previous = this.frame; }

    display(clock: Clock, turn: Turn, now: Sample): number | undefined {
        const start = int(turn.started_wall_ns);
        if (start === null || !now.boot_id || now.boot_ns === null ||
            turn.status !== 'running' || turn.phase === 'stop_pending') return;
        const wallOnly = clock === 'total' && turn.start_source === 'transcript' &&
            turn.boot_id === null && turn.started_boot_ns === null;
        let elapsed: bigint | null;
        if (clock === 'active') {
            const timer = StatusTimer.load(turn.active_clock);
            if (!timer || timer.degraded || timer.frozen_ns !== null || timer.waits.length || !timer.trustedSample(now)) return;
            elapsed = timer.elapsed(now);
        } else {
            if (!wallOnly && (turn.boot_id !== now.boot_id || int(turn.started_boot_ns) === null)) return;
            elapsed = taskElapsed(turn, now);
        }
        if (elapsed === null || elapsed < 0n) return;
        // A pause, reattribution or corrected clock changes this origin.
        const origin = wallOnly ? start : now.boot_ns - elapsed, old = this.previous[clock], actual = elapsed / SECOND;
        let seconds = actual;
        if (old && old.prompt === turn.prompt_id && old.start === start && old.phase === turn.phase &&
            old.origin === origin && actual === old.seconds + 2n && elapsed % SECOND <= TOLERANCE &&
            continuous(old, now, wallOnly)) seconds--;
        this.frame[clock] = { prompt: turn.prompt_id, start, phase: turn.phase, origin, sample: { ...now }, wallOnly, seconds };
        return seconds === actual ? undefined : Number(seconds);
    }
}
