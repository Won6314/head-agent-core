import { readStart } from '../../core/start.mjs';

// Client writes after session/new, before the first prompt (core/start.mjs). Only SessionStart
// consumes it, once.
export const takeStart = (project, id) => readStart(project, id, 'antigravity', { consume: true });
