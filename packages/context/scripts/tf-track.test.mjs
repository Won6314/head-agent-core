import { COURSE } from './test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { sessions } from '../core/sessions.mjs';
import * as T from '../core/tf.mjs';
import { closeLine } from '../core/app-turn.mjs';
import { startReport, endReport } from '../core/self-report.mjs';
import { hold } from '../core/lock.mjs';
import { actions } from './tf.mjs';

const root = process.env.HEAD_CONTEXT_TEST_ROOT || os.tmpdir();

test('a roster from before tracks keeps every current member: marked, on its branch only when that is its own; let-go lines leave after one backup; a closed TF is not touched', () => {
  const dir = fs.mkdtempSync(path.join(root, 'track-'));
  fs.mkdirSync(path.join(dir, '.head'));
  const s = sessions(dir, { host: 'claude' });
  s.create({ name: 's1', context: '# s1\n\n시험', conversation_id: 'mgr' });
  const on = (id, branch) => {
    s.load({ name: 's1', conversation_id: id });
    if (!branch) return;
    if (!s.view('s1').branches.some((b) => b.name === branch))
      s.branch({ action: 'create', branch, goal: branch, problem: 'P', ...COURSE, conversation_id: id });
    s.save({ branch, next: 'n', files: [], summary: '일', history: 'x', conversation_id: id });
  };
  on('mgr', 'managed');
  on('own', 'own-work');
  on('main');
  on('twin1', 'shared');
  on('twin2', 'shared');
  on('beside', 'managed');
  on('elsewhere', 'other-tf');
  const line = (role, id, more = {}) => ({ role, host: 'claude', id, previous: [], session: 's1', how: 'bound', status: '진행', next: '', ...more });
  const file = (name) => path.join(dir, '.head/tf', name, 'tf.json');
  const put = (name, tf) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), JSON.stringify({ version: 1, name, title: name, goal: '', permission: 'full', asks: [], recent: [], ...tf }));
    return fs.readFileSync(file(name), 'utf8');
  };
  const manager = (id) => ({ host: 'claude', id, previous: [] });
  const gone = line('떠남', 'gone', { removed_at: '2026-12-01T00:00:00Z', detail: '여기만 있는 상세' });
  const before = put('tf1', {
    status: 'open',
    manager: manager('mgr'),
    members: [gone, line('제 일', 'own'), line('메인', 'main'), line('둘1', 'twin1'), line('둘2', 'twin2'), line('겹침', 'beside'), line('뜨는 중', null, { slot: 'S' })],
  });
  put('tf2', { status: 'open', manager: manager('m2'), members: [line('저쪽', 'elsewhere')] });
  const closed = put('old', { status: 'closed', manager: manager('m3'), members: [gone] });
  const read = (name) => JSON.parse(fs.readFileSync(file(name), 'utf8'));
  const write = () => T.withTf(dir, (ctx) => ctx.save(ctx.get('tf1')));
  write();
  assert.deepEqual(
    read('tf1').members.map((m) => [m.role, m.id, m.legacy, m.branch]),
    [
      ['제 일', 'own', true, 'own-work'],
      ['메인', 'main', true, undefined],
      ['둘1', 'twin1', true, undefined],
      ['둘2', 'twin2', true, undefined],
      ['겹침', 'beside', true, undefined],
      ['뜨는 중', null, true, undefined],
    ],
  );
  const backup = path.join(dir, '.head/backup/tf-tf1-before-tracks.json');
  assert.equal(fs.readFileSync(backup, 'utf8'), before);
  assert.equal(fs.readFileSync(file('old'), 'utf8'), closed);
  // It opens its own branch, and an older core lets another one go: the line gets the branch, the first backup stays.
  on('main', 'opened-later');
  const now = read('tf1');
  now.members.push({ ...gone, role: '또 떠남' });
  fs.writeFileSync(file('tf1'), JSON.stringify(now));
  write();
  assert.equal(read('tf1').members.find((m) => m.role === '메인').branch, 'opened-later');
  assert.equal(read('tf1').members.length, 6);
  assert.equal(fs.readFileSync(backup, 'utf8'), before);
  // No backup can be made: nothing is taken out.
  fs.rmSync(path.join(dir, '.head/backup'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.head/backup'), 'not a folder');
  now.members = [gone, line('제 일', 'own')];
  fs.writeFileSync(file('tf1'), JSON.stringify(now));
  write();
  assert.deepEqual(read('tf1').members.map((m) => m.role), ['떠남', '제 일']);
});

// A managed TF with one member `w` on its track s1/job, each record at a time of its own (a second apart, the last ones
// just before now). Its app's record of it (transcript) and its turn report are files, as the app and its hooks leave.
const iso = (ms) => new Date(ms).toISOString();
const call = {
  claude: (at, name, input) => ({ type: 'assistant', timestamp: iso(at), message: { content: [{ type: 'tool_use', name, input }] } }),
  codex: (at, item) => ({ type: 'event_msg', timestamp: iso(at), payload: { type: 'item_completed', item } }),
  antigravity: (at, name, args) => ({ type: 'PLANNER_RESPONSE', created_at: iso(at), step_index: 1, tool_calls: [{ name, args }] }),
};
function team(host = 'claude', me = 'w') {
  const dir = fs.mkdtempSync(path.join(root, 'close-'));
  fs.mkdirSync(path.join(dir, '.head'));
  let clock = Date.now() - 60000;
  const tick = () => (clock += 1000);
  const store = (h) => sessions(dir, { host: h, now: () => clock });
  store('claude').create({ name: 's1', context: '# s1\n\n시험', conversation_id: 'mgr' });
  const transcript = path.join(dir, 'w.jsonl');
  fs.writeFileSync(transcript, '');
  store(host).note(me, { transcript_path: transcript });
  store(host).load({ name: 's1', conversation_id: me });
  const t = {
    dir,
    id: me,
    tick,
    row: () => T.seated(T.allTfs(dir)[0])[0],
    recent: () => T.allTfs(dir)[0].recent,
    open: (branch) => (tick(), store(host).branch({ action: 'create', branch, goal: branch, problem: 'P', ...COURSE, conversation_id: me })),
    save: (branch, extra = { next: '다음 일' }, [h, id] = [host, me]) => {
      tick();
      if (h !== host || id !== me) store(h).load({ name: 's1', conversation_id: id });
      return store(h).save({ branch, files: [], summary: `저장 ${clock}`, history: `본문 ${clock}`, conversation_id: id, ...extra });
    },
    end: (who) => t.save('job', { recap: '다 고쳤다\n둘째 줄' }, who),
    load: (branch) => (tick(), store(host).load({ name: 's1', branch, conversation_id: me })),
    record: (...rows) => fs.appendFileSync(transcript, rows.map((r) => `${JSON.stringify(r)}\n`).join('')),
    edit: () => t.record(call.claude(tick(), 'Edit', {})),
    turn: (end = { background: [] }) => {
      startReport(dir, { host, id: me, text: '일', owner: { pid: process.pid } });
      endReport(dir, { host, id: me, outcome: 'ok', text: '끝', ...end });
    },
    todo: (due) => store(host).todo({ action: 'add', text: '다시 보기', due, kind: 'needs_decision', branch: 'job', conversation_id: me }),
    rest: () => actions.wait({ host, id: me, project: dir }, { for: '답' }),
    letGo: () => actions.wait({ host: 'claude', id: 'mgr', project: dir }, { role: 'job' }),
    close: () => closeLine(dir, 'tf1', t.row().closing.key),
  };
  t.open('job');
  t.save('job');
  t.record(call.claude(clock, 'Read', {}));
  T.withTf(dir, (ctx) => {
    const { tf } = T.promote(ctx, { name: 'tf1', host: 'claude', id: 'mgr' });
    T.addMember(ctx, tf, { role: 'job', host, id: me, session: 's1', branch: 'job', how: 'bound' });
  });
  t.turn();
  return t;
}
const DUE = '2099-01-01';

test('a track closed by its own save: off the roster at once, its conversation closed after the turn, the manager told its recap and record', () => {
  const t = team();
  assert.match(t.end(), /관리 TF 'tf1' 명단에서 빠졌습니다\. 이 턴이 끝나면 이 대화가 닫힙니다/);
  assert.equal(T.current(T.allTfs(t.dir)[0]).length, 0);
  const { closing } = t.row();
  assert.deepEqual([closing.kind, closing.by], ['end', 'claude:w']);
  assert.deepEqual([t.recent()[0].text, t.recent()[0].track], ['다 고쳤다', 's1/job']);
  assert.match(sessions(t.dir).inspect({ action: 'entry', id: t.recent()[0].record }), /다음|저장/);
  startReport(t.dir, { host: 'claude', id: 'w', text: '더', owner: { pid: process.pid } });
  assert.deepEqual(t.close(), { done: false, why: '턴을 돌고 있음' });
  assert.ok(t.row());
  t.turn();
  assert.equal(t.close().act, 'close');
  assert.equal(t.row(), undefined);
});

test('a conversation that must stay is not closed: a manager, one working elsewhere, a branch open again', () => {
  // It manages another TF.
  let t = team();
  T.withTf(t.dir, (ctx) => T.promote(ctx, { name: 'tf0', host: 'claude', id: 'x' }));
  t.end();
  T.withTf(t.dir, (ctx) => {
    ctx.get('tf0').manager = { host: 'claude', id: 'w', previous: [] };
    ctx.save(ctx.get('tf0'));
  });
  const line = () => T.seated(T.allTfs(t.dir).find((x) => x.name === 'tf1'))[0];
  assert.equal(closeLine(t.dir, 'tf1', line().closing.key).act, 'finish');
  assert.equal(line(), undefined);
  // It went on with other work after its closing save: only the line goes, however late that is noticed.
  t = team();
  t.end();
  t.save(null, {});
  assert.equal(t.close().act, 'release');
  assert.equal(t.row(), undefined);
  // It went to another branch without saving there.
  t = team();
  t.open('aside');
  t.save('aside');
  t.load('job');
  t.end();
  t.load('aside');
  assert.equal(t.close().act, 'release');
  // Another conversation closed the branch while it is on another one.
  t = team();
  t.load('main');
  t.end(['codex', 'other']);
  assert.equal(t.close().act, 'release');
  // The branch is opened again before the close: a member as before, its line in recent gone.
  t = team();
  t.end();
  const key = t.row().closing.key;
  t.load('job');
  assert.deepEqual([t.row().closing, t.row().id, t.recent().length], [undefined, 'w', 0]);
  assert.deepEqual(closeLine(t.dir, 'tf1', key), { done: true, act: null });
  assert.equal(t.row().id, 'w');
});

test('work not saved is not lost: held with the reason, whoever closed the branch; saved again, it closes', () => {
  // Its own closing save, then new work.
  let t = team();
  t.end();
  t.edit();
  assert.equal(t.close().held, true);
  assert.match(t.row().closing.why, /^마지막 저장\(\d{4}-.*\) 뒤에 한 일이 저장되지 않음/);
  t.end();
  assert.equal(t.close().act, 'close');
  // Closed by another one, on the track: what it did since its own save counts, not the closing.
  t = team();
  t.edit();
  t.end(['codex', 'other']);
  assert.equal(t.close().kind, 'work');
  t.end();
  assert.equal(t.close().act, 'close');
  // It never saved: not known.
  t = team();
  const never = path.join(t.dir, '.head/state/conversations/claude-new.json');
  fs.writeFileSync(never, JSON.stringify({ session: 's1', branch: 'job', transcript_path: path.join(t.dir, 'w.jsonl') }));
  T.withTf(t.dir, (ctx) => {
    ctx.get('tf1').members[0].id = 'new';
    ctx.save(ctx.get('tf1'));
  });
  t.end(['codex', 'other']);
  assert.equal(t.close().kind, 'unknown');
  assert.ok(t.row());
  // Its record is gone: not known.
  t = team();
  t.end();
  fs.rmSync(path.join(t.dir, 'w.jsonl'));
  assert.equal(t.close().kind, 'unknown');
});

test('something running in the background holds the close, and so does not knowing; its end lets it close', () => {
  const t = team();
  t.end();
  t.turn({ background: [{ id: 'b1', name: 'sleep 90' }] });
  assert.equal(t.close().kind, 'background');
  assert.match(t.row().closing.why, /돌고 있음: sleep 90/);
  for (const [end, why] of [[{}, '옛 훅'], [{ outcome: 'interrupted', background: null }, '턴이 오류나 중단으로 끝남']]) {
    fs.rmSync(path.join(t.dir, '.head/state/report/claude-w.json'));
    t.turn(end);
    assert.equal(t.close().kind, 'background-unknown');
    assert.ok(t.row().closing.why.includes(why), why);
  }
  t.turn({ background: [{ id: 'b1', name: 'sleep 90' }] });
  t.record({ type: 'queue-operation', operation: 'enqueue', timestamp: iso(Date.now() + 1000), content: '<task-notification>\n<task-id>b1</task-id>' });
  assert.equal(t.close().act, 'close');
  // Codex: a subagent is running until its last word is that it completed; a command by its process.
  const c = team('codex', `w-${process.pid}`); // told by its processes: an id no other run has
  const agent = (kind, at) => call.codex(at, { type: 'SubAgentActivity', kind, agent_thread_id: 'a1', agent_path: '/root/find' });
  c.record(agent('started', c.tick()), agent('completed', c.tick()), agent('interacted', c.tick()));
  c.end();
  assert.deepEqual(c.close().names, ['/root/find']);
  c.record(agent('completed', c.tick()));
  const child = spawn('sleep', ['30'], { env: { ...process.env, CODEX_THREAD_ID: c.id }, stdio: 'ignore' });
  try {
    if (process.platform === 'linux') assert.deepEqual(c.close().names, ['sleep 30']);
  } finally {
    child.kill('SIGKILL');
  }
  // Antigravity: a command sent to the background until it is told finished.
  const a = team('antigravity');
  const step = (n, type, content, status = 'DONE') => ({ step_index: n, type, status, created_at: iso(a.tick()), content });
  a.record(
    { type: 'PLANNER_RESPONSE', step_index: 4, created_at: iso(a.tick()), tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test' } }] },
    step(5, 'GENERIC', 'Tool is running as a background task with task id: w/task-5\n', 'RUNNING'),
  );
  a.end();
  assert.deepEqual(a.close().names, ['npm test']);
  a.record(step(9, 'SYSTEM_MESSAGE', '[Message] sender=w/task-5 content=Task id "w/task-5" finished with result:'));
  assert.equal(a.close().act, 'close');
});

test('a member rests: only with its work saved and a day to come back to; the line stays, the conversation closes; going on cancels it', () => {
  const t = team();
  assert.throws(t.rest, /다시 볼 날짜가 없습니다/);
  t.todo(DUE);
  assert.match(t.rest(), /쉬기로 적었습니다/);
  // Held, saved, asked again: it rests from then on.
  t.edit();
  assert.equal(t.close().kind, 'work');
  assert.throws(t.rest, /뒤에 한 일이 있어 쉬지 않았습니다/);
  t.save('job');
  t.rest();
  assert.equal(t.close().act, 'close');
  const { id, status, previous, waiting, closing } = t.row();
  assert.deepEqual([id, status, previous, waiting.for, closing], [null, '기다림', ['w'], '답', undefined]);
  // It went to another branch after it was to rest, or saved: it works on.
  for (const go of [(m) => m.load('main'), (m) => m.save('job')]) {
    const m = team();
    m.todo(DUE);
    m.rest();
    while (m.tick() < Date.now() + 1000);
    go(m);
    assert.equal(m.close().act, 'cancel');
    assert.deepEqual([m.row().id, m.row().status, m.row().closing], ['w', '진행', undefined]);
  }
});

test('work not saved refuses a rest, in each app, and to the manager too; a note on main does not hide it', () => {
  const save = { claude: 'Bash', codex: 'FileChange', antigravity: 'write_to_file' };
  for (const host of ['claude', 'codex', 'antigravity']) {
    const t = team(host);
    t.todo(DUE);
    // What is no work: reading, sending, the TF script, head-context's tools.
    const script = 'node /plugin/scripts/tf.mjs status | head -40';
    if (host === 'claude')
      t.record(call.claude(t.tick(), 'Bash', { command: script }), call.claude(t.tick(), 'SendMessage', {}), call.claude(t.tick(), 'mcp__plugin_head-context_session__todo', { action: 'add' }));
    if (host === 'codex')
      t.record(
        call.codex(t.tick(), { type: 'CommandExecution', command: ['/bin/bash', '-lc', script] }),
        call.codex(t.tick(), { type: 'McpToolCall', pluginId: 'head-context@x', tool: 'send', arguments: {} }),
        call.codex(t.tick(), { type: 'CommandExecution', command: ['/bin/bash', '-lc', 'npm test'], duration: { secs: 60, nanos: 0 } }),
      );
    if (host === 'antigravity')
      t.record(
        call.antigravity(t.tick(), 'run_command', { CommandLine: script }),
        call.antigravity(t.tick(), 'call_mcp_tool', { ServerName: 'head-context_session', ToolName: 'send', Arguments: {} }),
      );
    t.rest();
    const at = t.tick();
    t.record(
      host === 'codex'
        ? call.codex(at, { type: 'FileChange', changes: {} })
        : call[host](at, save[host], { command: 'npm run build', TargetFile: 'a' }),
    );
    assert.throws(t.rest, (e) => e.code === 'E56', host);
    const before = JSON.stringify(t.row());
    assert.throws(t.letGo, (e) => e.code === 'E56', host);
    assert.equal(JSON.stringify(t.row()), before, host);
    t.save(null, {});
    assert.throws(t.letGo, (e) => e.code === 'E56', `${host}: on main after a note there`);
    assert.equal(JSON.stringify(t.row()), before, host);
    t.load('job');
    assert.throws(t.rest, (e) => e.code === 'E56', `${host}: a note on main`);
  }
});

test('a save never fails for the managed TF: the roster held by another process, or broken', async () => {
  const t = team();
  fs.writeFileSync(path.join(t.dir, '.head/tf/tf1/tf.json'), '{broken');
  assert.match(t.end(), /작업 브랜치를 닫아/);
  const held = team();
  const lock = hold(path.join(held.dir, '.head/tf/.all'));
  const said = [];
  const was = console.error;
  console.error = (line) => said.push(line);
  try {
    assert.match(held.end(), /작업 브랜치를 닫아/);
  } finally {
    console.error = was;
    lock.release();
  }
  assert.match(said[0], /잠금을 얻지 못했습니다/);
  // The manager's next reading puts it right.
  T.syncTracks(held.dir);
  assert.equal(held.row().closing.kind, 'end');
});
