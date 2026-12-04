import { writeKey, portOf, askedOwner } from '../hosts/antigravity/wake-key.mjs';
import { agyOwner } from '../hosts/antigravity/process.mjs';
import { isWindows, windowsAncestors } from '../core/platform.mjs';

function registerWake() {
  const address = process.env.ANTIGRAVITY_LS_ADDRESS;
  const token = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!address || token === undefined)
    return 'head-context: 깨우기 등록 안 됨 — agy가 깨울 주소를 넘기지 않았습니다.';
  if (portOf(address) === null)
    return 'head-context: 깨우기 등록 안 됨 — agy가 넘긴 주소를 쓸 수 없습니다.';
  // Windows agy runs this command in a sandbox that cannot read agy's name or start time: the
  // ancestor whose request marker the hook left (outside the sandbox) is agy.
  const owner = isWindows ? askedOwner(windowsAncestors(process.ppid)) : agyOwner();
  if (!owner.pid || !owner.start)
    return 'head-context: 깨우기 등록 안 됨 — agy 프로세스를 찾지 못했습니다.';
  try { writeKey(owner, { address, token }); } catch (error) {
    return `head-context: 깨우기 등록 안 됨 — 기록을 쓰지 못했습니다(${error.code || error.name}).`;
  }
  return 'head-context: 깨우기 등록됨';
}
console.log(registerWake());
