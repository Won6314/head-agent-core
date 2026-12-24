import fs from 'node:fs';
import path from 'node:path';
import { HOST_RE, ID_RE, locations, readState, recordFile } from '../core/storage.mjs';
import { transcriptsOf as claudeTranscriptsOf } from './claude/process.mjs';
import { recentPart as claudeRecent } from './claude/recent.mjs';
import { recentPart as codexRecent, rolloutAt } from './codex/recent.mjs';
import { registered as codexRegistered } from './codex/register.mjs';
import { recentPart as agyRecent, steps as agySteps } from './antigravity/transcript.mjs';
import { appData as agyAppData } from './antigravity/wake-key.mjs';

// The last exchanges of a conversation another one replaced, whichever app it ran in: each app's start hook gives
// them to the conversation that goes on from it. Neither core/sessions.mjs nor node:sqlite is needed here (an older
// Node still gives them), and the imports are literal so that scripts/build-codex.mjs takes every parser along.

// Where the conversation's record is: the path given, the one on its connection record, else the app's own place for
// it (fallbackTranscript: where a Claude caller expects it, used when it is there); a Codex one archived since, where it
// went. null when there is no telling.
export function resolveTranscriptPath(project, target = {}) {
  const file = recordedPath(project, target);
  return target.host === 'codex' ? rolloutAt(file) : file;
}
function recordedPath(project, { host, id, transcriptPath, fallbackTranscript }) {
  if (transcriptPath) return transcriptPath;
  if (!HOST_RE.test(host ?? '') || !ID_RE.test(id ?? '')) return null;
  try {
    const known = readState(recordFile(locations(project).state, 'conversations', id, host), null)?.transcript_path;
    if (known) return known;
  } catch {
    /* the connection record cannot be read: the app's own place */
  }
  if (host === 'claude')
    return fallbackTranscript && fs.existsSync(fallbackTranscript)
      ? fallbackTranscript
      : path.join(claudeTranscriptsOf(project), `${id}.jsonl`);
  if (host === 'codex') return codexRegistered(id)?.transcript_path || null;
  if (host === 'antigravity')
    return path.join(agyAppData(), 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl');
  return null;
}
// target: {host, id, transcriptPath?, fallbackTranscript?}; options: core/recent.mjs renderRecent's. '' for none.
export function recentFromHost(project, target, options = {}) {
  const file = resolveTranscriptPath(project, target);
  if (!file) return '';
  if (target.host === 'claude') return claudeRecent(file, options);
  if (target.host === 'codex') return codexRecent(file, options);
  if (target.host === 'antigravity') return agyRecent(agySteps(file), file, { ...options, beforeCheckpoint: false });
  return '';
}
