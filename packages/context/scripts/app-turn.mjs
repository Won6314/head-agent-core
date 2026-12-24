// A conversation's command-line turns, run detached (core/app-turn.mjs):
//   node app-turn.mjs <project> <host> <conversation id>   the waiting messages, one turn each
//   node app-turn.mjs --new <project> <slot>               a TF spawn's first turn, then as above
//   node app-turn.mjs --close <project> <TF> <key>         a TF member's conversation closed once its turn is over
import { runTurns, runNew, runClose } from '../core/app-turn.mjs';
const args = process.argv.slice(2);
try {
  if (args[0] === '--new' && args.length === 3) await runNew(args[1], args[2]);
  else if (args[0] === '--close' && args.length === 4) await runClose(args[1], args[2], args[3]);
  else if (args.length === 3 && ['claude', 'codex', 'antigravity'].includes(args[1])) await runTurns(...args);
  else throw new Error('사용법: app-turn.mjs <project> <host> <id> | --new <project> <slot> | --close <project> <TF> <key>');
} catch (error) {
  console.error(`head-context: ${error.message}`);
  process.exitCode = 1;
}
