export { safeTarget } from './paths.js';
export { commit } from '../recovery/files.js';
export interface Change {
    name: string;
    path: string;
    raw: Buffer | null;
    desired: Buffer | null;
    /** A byte revision alone cannot protect a reviewed permission change. */
    reviewed?: { mode: number | null; identity: string | null };
}
