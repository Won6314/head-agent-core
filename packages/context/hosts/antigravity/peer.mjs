import { antigravityLive, readPresence, queue } from './threads.mjs';
import { wake } from './wake.mjs';
import { isTerminal, ended } from './turn.mjs';
import { resumeOrQueue } from '../../core/app-turn.mjs';
// A conversation that ran in a terminal agy or `agy -p` and whose agy has ended gets the message
// by one command-line turn ('resumed', core/app-turn.mjs); resume: false never takes that branch.
export const antigravityPeer = {
  host: 'antigravity',
  live: antigravityLive,
  accepts: (target) => target.startsWith('antigravity:'),
  async send(target, text, { project, from, fromName, resume = true }) {
    const id = /^antigravity:([A-Za-z0-9_-]+)$/.exec(target)?.[1];
    const presence = id && readPresence(project, id);
    if (!presence) throw new Error(`받는 Antigravity 대화를 찾을 수 없습니다: ${target}`);
    if (resume && isTerminal(presence) && ended(presence)) {
      const how = resumeOrQueue(project, 'antigravity', id, { from, from_name: fromName, text });
      if (how) return how;
    }
    queue(project, id, { from, from_name: fromName, text });
    return (await wake(presence, id)) ? 'started' : 'queued';
  },
};
