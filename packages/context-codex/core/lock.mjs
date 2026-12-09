import fs from 'node:fs';
import path from 'node:path';
import { noSymlink } from './storage.mjs';
import { pidAlive } from './liveness.mjs';

// The lock is a directory holding its owner's pid. A lock whose owner has died
// (a killed hook, a restarted server mid-read) is moved aside and removed, so it
// can never hold every later writer and reader off for good.
function lockOwner(lock) {
  try {
    return Number(fs.readFileSync(path.join(lock, 'owner'), 'utf8')) || null;
  } catch {
    return null;
  }
}
function clearStale(lock) {
  let age;
  try {
    age = Date.now() - fs.statSync(lock).mtimeMs;
  } catch {
    return true;
  }
  const owner = lockOwner(lock);
  // Without an owner file the holder may be between mkdir and writing it.
  if (owner ? pidAlive(owner) : age < 30000) return false;
  const aside = `${lock}.stale-${process.pid}-${Date.now()}`;
  try {
    fs.renameSync(lock, aside);
  } catch {
    return true;
  }
  // Another process may have replaced the dead lock in between; give it back.
  if (lockOwner(aside) !== owner) {
    try {
      fs.renameSync(aside, lock);
    } catch {
      /* a newer lock already stands there: nothing to give back */
    }
    return false;
  }
  fs.rmSync(aside, { recursive: true, force: true });
  return true;
}
export function locked(file, fn) {
  noSymlink(file);
  const lock = file + '.lock',
    until = Date.now() + 10000;
  while (true) {
    try {
      fs.mkdirSync(lock);
      try {
        fs.writeFileSync(path.join(lock, 'owner'), String(process.pid));
      } catch {
        /* the lock holds without its owner file; clearStale then goes by its age */
      }
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (clearStale(lock)) continue;
      if (Date.now() > until) throw new Error(`잠금을 얻지 못했습니다: ${file}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    return fn();
  } finally {
    release(lock);
  }
}
// A lock held for long (one conversation's command-line turns, core/app-turn.mjs): taken once
// without waiting. {release()} when it was taken; null while a living owner holds it. A dead
// owner's lock is cleared the way locked() clears it, and taken once more.
export function hold(file) {
  noSymlink(file);
  const lock = file + '.lock';
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.mkdirSync(lock);
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (attempt || !clearStale(lock)) return null;
      continue;
    }
    try {
      fs.writeFileSync(path.join(lock, 'owner'), String(process.pid));
    } catch {
      /* the lock holds without its owner file; clearStale then goes by its age */
    }
    return { release: () => release(lock) };
  }
  return null;
}
// Whether a living owner holds the lock of `file` (hold or locked) now.
export function heldBy(file) {
  const lock = file + '.lock';
  let age;
  try {
    age = Date.now() - fs.statSync(lock).mtimeMs;
  } catch {
    return false;
  }
  const owner = lockOwner(lock);
  // Without an owner file the holder may be between mkdir and writing it (clearStale's rule).
  return owner ? pidAlive(owner) : age < 30000;
}
function release(lock) {
  let error;
  for (let attempt = 0; attempt <= 10; attempt++) {
    if (attempt) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    try {
      fs.rmSync(lock, { recursive: true, force: true });
      return;
    } catch (e) {
      if (!['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(e.code)) break;
    }
  }
  try {
    fs.renameSync(lock, `${lock}.stale-${process.pid}-${Date.now()}`);
    return;
  } catch (e) {
    error = e;
  }
  try {
    process.stderr.write(
      `head-context: 잠금 해제 실패: ${lock} (${String(error.code || error.message).replace(/[\r\n]/g, ' ')})\n`,
    );
  } catch {
    /* Release diagnostics must not replace the callback's result or exception. */
  }
}
