// Claude Code side of a message to another conversation: the plugin's SendMessage hook runs
//   node relay.mjs <project> <codex:|antigravity:|claude:<id>|uds:<socket>> <from address> [<from name>]
// with the message text on stdin, and prints {"delivered":true,"how":"started"|"app-queued"|"queued"|"sent"|"resumed"}
// or {"delivered":false,"reason":"..."}. An address whose TF place another conversation took over (core/tf.mjs
// resolveMovedAddress) is sent to at the new one, one whose track has none now to the manager, and the answer adds to, redirected_from and note.
// A uds:<socket> address is the app's own to deliver: unless it is known to have moved so, nothing is sent and the
// answer is {"passthrough":true}.
import fs from 'node:fs';
import { deliverToCodex } from '../hosts/codex/deliver.mjs';
import { antigravityPeer } from '../hosts/antigravity/peer.mjs';
import { claudePeer } from '../hosts/claude/peer.mjs';
import { sessionIdForSocket } from '../hosts/claude/process.mjs';
import { resolveMovedAddress, movedSend, movedText } from '../core/tf.mjs';
const [project, rawTo = '', from, fromName] = process.argv.slice(2);
const say = (answer) => console.log(JSON.stringify(answer));

// Where a socket's conversation moved to; not redirected when that cannot be told.
function movedSocket(socket) {
  let id = null;
  try {
    id = sessionIdForSocket(socket);
  } catch {
    /* not known to have moved */
  }
  return id ? resolveMovedAddress(project, `claude:${id}`, { from }) : { redirected: false };
}
async function deliver(to, text) {
  if (antigravityPeer.accepts(to)) return antigravityPeer.send(to, text, { project, from, fromName });
  if (/^claude:[A-Za-z0-9_-]+$/.test(to)) return claudePeer.send(to, text, { project, from, fromName });
  return deliverToCodex(project, to.slice('codex:'.length), text, { from, fromName });
}
async function relay() {
  const socket = rawTo.startsWith('uds:');
  const text = () => fs.readFileSync(0, 'utf8');
  const moved = socket ? movedSocket(rawTo.slice(4)) : resolveMovedAddress(project, rawTo, { from });
  if (socket && !moved.redirected) {
    try {
      text(); // the sender's pipe is read to its end all the same
    } catch {
      /* nothing is sent from here */
    }
    return { passthrough: true };
  }
  const to = moved.redirected ? moved.to : rawTo;
  if (!/^(antigravity:|claude:[A-Za-z0-9_-]+$|codex:[A-Za-z0-9_-]+$)/.test(to))
    throw new Error('사용법: relay.mjs <project> codex:<thread id> <from> [<from name>]');
  if (!project || !from) throw new Error('project와 from이 필요합니다.');
  if (to === from) throw new Error('이 대화 자신에게는 보낼 수 없습니다.');
  const how = await movedSend(moved, () => deliver(to, movedText(moved, text())));
  return {
    delivered: true,
    how,
    ...(moved.redirected ? { to, redirected_from: rawTo, note: moved.note } : {}),
  };
}
try {
  say(await relay());
} catch (error) {
  say({ delivered: false, reason: error.message });
}
