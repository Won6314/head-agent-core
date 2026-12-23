import { runHook } from '../hosts/antigravity/hook.mjs';
// HEAD_CONTEXT_OFF=1: a run that is no conversation of the project's (head-cross). Nothing is read, registered or said.
if (process.env.HEAD_CONTEXT_OFF !== '1') await runHook();
