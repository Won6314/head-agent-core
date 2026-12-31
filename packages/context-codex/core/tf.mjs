import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  locations,
  atomicJSON,
  atomicText,
  readState,
  validName,
  noSymlink,
  optionalRead,
  line,
  parsePreviousRef,
  formatPreviousRef,
  tilde,
} from './storage.mjs';
import { locked, hold, heldBy } from './lock.mjs';
import { tfRestCommand } from './project.mjs';
import * as H from './tf-history.mjs';
import {
  ASK,
  ASK_TURN,
  ON,
  ago,
  askStates,
  dayOf,
  heldStates,
  isoOf,
  keepStates,
  keptStates,
  lastTurn,
  stateName,
  stateNow,
  stateText,
  turnBase,
  turnFile,
  wakesByTurn,
} from './conversation-state.mjs';
import { ABANDONED, isOpen as branchOpen, openAt } from './lifecycle.mjs';
import { GOAL, ONGOING, courseMissing, docFile, readCourse } from './branch-doc.mjs';
import { FIELD_NAME, briefText, briefingOf, contractFile, contractState, nextStep, stageText } from './contract.mjs';
import { endingOf, onTrack, ownRecords, placeOf, sessionFacts, trackFacts } from './tf-track.mjs';
import { reportOf, autoCompactOff, backgroundOf, backgroundUnknown } from './self-report.mjs';
import { workedAfter } from './turn-tail.mjs';
import { today } from './todo.mjs';
import { clock } from './map-view.mjs';

// The managed TF (관리 TF): one manager conversation that runs member conversations, with a
// board the user reads beside it. Its records live in the project, .head/tf/<name>/:
//   tf.json   — {version, name, title, goal, status:'open'|'closed', permission:'full'|'project',
//                manager:{host,id,since,previous}, under?:{tf,session,branch}, members:[{role,host,id,previous,session,branch,how,
//                slot?,slot_at?,status,next,detail?,refs?,waiting?,failed?,closing?,legacy?,added_at,updated_at}],
//                asks:[{key,title,recommend,text?,settles?,targets?,options?,items?,unknown?,refs?,waiting?,at,since?,must?}]
//                (in the order the board shows), recent:[{kind,text,at,track?,record?,must?,ask?}],
//                checkpoint?, created_at, updated_at, closed_at?}. A closed TF stays closed.
//                under: the track (a line of another TF) whose conversation opened this TF. While that TF is open, the
//                conversation on that line is this one's manager (managerOf), and manager is kept equal to it (align) for
//                whoever reads the file; with none on it this TF waits, manager naming the one before.
//                A member line is a track: the work branch `branch` of the work session `session`. host and id are the
//                conversation on it now, id null when there is none; the ones that left are in previous. slot: a
//                conversation is being started there (slot_at: since when; back: the same slot when it is one brought back). waiting {for, at, none?}: what it waits for (none: it was only closed to make way, no waiting began).
//                failed {at, why}: the last start that failed. closing {key, kind: 'end' | 'wait', since, by?, recent?,
//                close? (a 'wait' that makes way for another conversation), why?, unsure? (whether it was closed or put to sleep is not known), tried_at?}: its conversation is to be closed ('end': the branch is closed, the line is no
//                member any more). legacy: a line from before tracks; it may have no branch. A line that goes is
//                deleted; removed_at is only on lines older cores let go (withTf takes them out).
//                recent: track ('<session>/<branch>') and record (its record ID) are on a closed track's line.
//                (0.10.4, gathering for the person) checkpoint: {title?, roles:[the members whose result it
//                gathers], set_at, raised_at: null | when it was raised to the person, raised_text?, early?}: a member's
//                result is back when its line turned 끝남 or 기다림 after set_at (status_at), or it is gone.
//                must (필수 확인, on an ask or a member line): {text: the person's own words for when to be told, at: when it
//                was put, check_at?: a time the person named, due_at?, due_text?: when the manager saw the condition
//                met, told_at?, told_via?: when someone told the person of it}. A member line keeps status_at, when
//                its status last changed.
//                (0.10.5) model?, effort?: on a spawned member line, the model and reasoning effort it was started
//                with, only when the manager gave them (a member started on its app's default has neither).
//                An ask's text and a member's detail may have several lines (paragraphs and '- ' bullets).
//                options: [{label, note?, rec: recommended or not}] (one thing to choose) or items: [{name, why ('' when
//                none was given), rec, alt?}] (several things decided together), never both; refs: [{label?, path: a
//                file or a URL}], the grounds, on an ask or a member line.
//                settles: [what becomes settled if the recommendation is taken], unknown: [what is not known], targets:
//                [like refs, what the person approves by looking at it]. An ask with no settles is from before them.
//                recent: ask, on the line of an answer, names the file the ask is kept in.
//                leaving {key, at, end: '끝남' | '흡수됨' | '그만둠', reason?, into?, by: the manager's address, discard?, why?,
//                tried_at?}: the manager takes the track out: its branch is ended, then its conversation closed, then the line goes.
//                rest {at, of: '<host>:<id>'}: the conversation of that address, still on the line, is asleep while the line waits;
//                a message wakes it. of another conversation: nothing (isResting).
//                gone {of: '<host>:<id>', state: 'closed' | 'crashed', at, by, seen_at}: what the environment holding the line's
//                conversation said became of it (noteStates); of another conversation, nothing.
//                untold {of: '<host>:<id>', since: {at, turn} | null, why, prompt?, was: {session, branch}, begun, ended, crashed}: that
//                conversation was brought back and its first message (core/tf-recall.mjs firstMessage) has not gone yet.
//                adopted {tf, at, expects, doing}: on a member line, the open TF of that name was taken in below this track as it was
//                (영입, adopt), with one line of each manager: why it was asked for and what is expected, and what that TF does. The line
//                is what counts: with it and no under in that TF, under is filled in (align). It goes with the line.
//                requests: [{tf, expects, by: the manager's address, at, role?}], the open TFs this one asked to take in and that have
//                not answered, one each; not there when none. Which still stand: requestsOf.
//                track_id: on a member line, the track's own ID, whoever is on it. logged, outbox: core/tf-history.mjs.
//   history.jsonl — what happened to the tracks (core/tf-history.mjs), written with tf.json.
//   answered/<time>-<key>.js — tfAnswered(<JSON>): {version, id (the file's name), key, answer, answered_at, ask: the
//                ask as it was}, one for each answer; the board page loads it when its line is opened.
//   board.js  — tfBoard(<JSON>); the board page (board.html, a copy of assets/tf-board.html)
//                loads it again every 2 seconds.
// This module is the only writer of these files, always under .head/tf/.all.lock (withTf). While that lock is held no
// other lock is taken: what is needed of a work session is read by core/tf-track.mjs. It knows no app: the caller says which app and conversation it is.
const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANAGER_FILE = path.join(PLUGIN, 'instructions', 'TF_MANAGER.md');
const BOARD_ASSET = path.join(PLUGIN, 'assets', 'tf-board.html');
export const MANAGER = '관리자';
export const STATUSES = ['진행', '막힘', '기다림', '끝남'];
const RECENT = 10;
// The board is read at a glance: these fields are short, with a cap in characters; the long text
// goes to the detail fields (an ask's text and waiting, a row's detail), shown when opened.
export const LIMITS = { title: 20, recommend: 12, next: 30 };
const KEY = /^[A-Za-z0-9가-힣._-]{1,20}$/;
const ID = /^[A-Za-z0-9_-]+$/;

// A refusal of the TF script, told as one line (상세변경계획 A ④).
export class TfError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const fail = (code, message) => {
  throw new TfError(code, message);
};
// What the manager of a TF asked for does first, when it is on no branch for that (E92, E93, E99, E49).
const MOVE_FIRST =
  '하던 일을 next와 함께 저장한다. 그다음 branch(action: "create", branch: <새 이름>, parent: "main", ongoing: <TF 전체로 끝없이 맡은 일>, problem, output, input, course)로 TF 전체를 맡는 브랜치를 연다. 끝없이 맡은 일이 아니면 ongoing 대신 goal에 TF 전체의 목표를 적고 accept에 --whole-tf를 더한다. 서 있던 브랜치의 일은 이 TF의 트랙으로 띄워 이어 갈 수 있다.';
const MOVE_AND_AGAIN = `요청은 그대로 있습니다. 이렇게 한 뒤 같은 accept를 다시 부르세요: ${MOVE_FIRST}`;
export const E = {
  // more: what is said after it.
  E2: (tf, member, joining = Boolean(member), more = '') =>
    fail(
      'E2',
      `이 대화는 이미 관리 TF '${tf.title}'의 ${member ? `구성원 '${member.role}'` : MANAGER}입니다. ${joining ? '이미 자리가 있는 대화는 다른 자리에 구성원으로 들어가지 못합니다.' : '한 대화가 관리하는 TF는 하나입니다.'}${more}`,
    ),
  E3: (tf, manager) =>
    fail('E3', `관리 TF '${tf.name}'에는 이미 관리자(${manager.host}:${String(manager.id).slice(0, 8)})가 있습니다.`),
  E4: (more = '') => fail('E4', `관리 TF의 관리자만 할 수 있습니다.${more}`),
  E5: (tf) => fail('E5', `관리 TF '${tf.name}'은 닫혀 있습니다.`),
  E6: () =>
    fail(
      'E6',
      "맡은 일 이름은 한 줄, 40자 이하이고 '관리자'가 아니며 레이더 표기 기호(= * > ! : [ ])를 쓰지 않고 이 TF의 현재 구성원과 겹치지 않아야 합니다.",
    ),
  E7: () => fail('E7', '대화 목록(conversations)의 보낼 곳을 그대로 주세요(claude:/codex:/antigravity:/uds:).'),
  E8: (address) => fail('E8', `이 프로젝트의 대화가 아닙니다: ${address}`),
  E9: () => fail('E9', '이 대화 자신은 대상이 될 수 없습니다.'),
  // manages: it is that TF's manager, and the TF can be taken in as it is.
  E10: (tf, manages = false) =>
    fail(
      'E10',
      manages
        ? `그 대화는 관리 TF '${tf.title}'의 관리자라 구성원으로 묶지 않았습니다. 그 TF를 닫지 않고 이 TF 아래로 영입하려면 --with-tf --expects <왜 영입하고 무엇을 기대하는지>를 더해 다시 부르세요. 그 관리자가 수락하면 영입됩니다.`
        : `그 대화는 관리 TF '${tf.title}'에 속해 있습니다. 사용자가 옮기라고 하면 그 TF 관리자가 먼저 풀어야 합니다.`,
    ),
  E11: (role) => fail('E11', `이 TF에 '${role}' 구성원이 없습니다.`),
  E12: () =>
    fail(
      'E12',
      '이 프로젝트에 첫 실행 질문이 남아 있어 띄운 대화의 첫 답을 가로챕니다. 사용자에게 먼저 답을 받으세요.',
    ),
  E13: (session) => fail('E13', `작업 세션 '${session}'이 없습니다.`),
  E14: () => fail('E14', '첫 지시는 비어 있지 않고 100,000바이트 이하여야 합니다.'),
  // stays: the line is kept as 막힘 (the start itself failed), else the roster is as it was.
  E15: (cause, stays) =>
    fail(
      'E15',
      `띄우지 못했습니다: ${String(cause).replace(/\.$/, '')}. ${stays ? '줄은 막힘으로 남겼습니다. 고친 뒤 spawn --role로 다시 붙이세요.' : '명단은 되돌렸습니다.'}`,
    ),
  E16: (more = '') => fail('E16', `이 대화는 관리 TF에 속하지 않습니다.${more}`),
  E17: () => fail('E17', '구성원은 "관리자" 주소만 받습니다.'),
  E18: (role) => fail('E18', `'${role}'은 아직 띄우는 중입니다. 첫 턴이 끝나면 주소가 생깁니다.`),
  E21: (key) => fail('E21', `현황판에 '${key}' 정할 것이 없습니다.`),
  E22: () => fail('E22', 'key는 영문·숫자·한글·._- 20자 이하입니다.'),
  E23: () => fail('E23', 'status는 진행·막힘·기다림·끝남 중 하나입니다.'),
  E24: (where) =>
    fail('E24', `이 대화는 작업 세션에 연결돼 있지 않습니다. 작업 세션을 먼저 불러오세요.${where ? ` (${where})` : ''}`),
  E25: () =>
    fail('E25', '그 대화는 작업 세션에 연결돼 있지 않습니다. 그 대화가 작업 세션을 먼저 불러와야 묶을 수 있습니다.'),
  E26: (name) => fail('E26', `관리 TF '${name}'이 없습니다.`),
  E29: () => fail('E29', '--to는 1 이상의 정수입니다(1이 맨 위).'),
  // 0.10.4 gathering for the person: the checkpoint and the must-check mark (필수 확인).
  E35: () =>
    fail(
      'E35',
      '이번 체크포인트가 없습니다. 먼저 `board --part checkpoint --member <맡은 일> …`로 무엇이 모이면 올릴지 정하세요(급해서 지금 올려야 하면 `raise --early <까닭>`).',
    ),
  E36: (at) => fail('E36', `이번 체크포인트는 이미 올렸습니다(${at}). 다음에 모을 것은 새 checkpoint로 정합니다.`),
  E37: (roles) =>
    fail(
      'E37',
      `아직 결과물이 돌아오지 않은 구성원이 있어 올리지 않았습니다: ${roles.map((r) => `'${r}'`).join(', ')}. 다 돌아오면(구성원 줄이 끝남·기다림) 올립니다. 급해서 먼저 올려야 하면 --early <까닭>.`,
    ),
  E38: () =>
    fail('E38', '--check-at은 시각입니다(예: 2026-12-11 15:30 은 이 컴퓨터 시간, 또는 시간대가 붙은 2026-12-11T15:30+09:00).'),
  E39: (flag) =>
    fail('E39', `필수 확인 표시에는 사용자가 말한 알릴 조건을 ${flag}에 사용자 말 그대로 적습니다(기본값 없음).`),
  E40: (what) => fail('E40', `${what}에 필수 확인 표시가 없습니다.`),
  E41: () => fail('E41', '--key <정할 것> 또는 --role <구성원> 중 하나만 줍니다.'),
  E42: () => fail('E42', '체크포인트에는 이번에 결과물이 모여야 할 구성원을 --member <맡은 일>로 하나 이상 줍니다(여러 번).'),
  // 0.10.5: a member started on a model and reasoning effort the manager chose.
  E43: (flag) =>
    fail(
      'E43',
      `${flag}에는 그 앱이 아는 이름 하나를 줍니다(영문·숫자·._:/[]- 80자 이하, 빈 값 안 됨). 고르지 않으려면 ${flag}를 빼면 그 앱의 기본으로 뜹니다.`,
    ),
  // 0.10.4: letting a member go says what becomes of its conversation; there is no default.
  E30: () =>
    fail(
      'E30',
      `구성원을 풀 때는 그 대화를 닫을지 남길지 정해야 합니다(풀지 않았습니다). ${CHOICES} 한 번에 한 구성원씩 풉니다.`,
    ),
  E31: (roles) =>
    fail(
      'E31',
      `TF를 닫으려면 구성원마다 그 대화를 닫을지 남길지 정해야 합니다(닫지 않았습니다). 정하지 않은 구성원: ${roles.map((r) => `'${r}'`).join(', ')}. --close <맡은 일>: 명단에서 풀고 그 대화를 닫음 · --keep <맡은 일>: 명단에서만 풀고 대화는 그대로 둠(스스로 도는 대화로 돌아감). 구성원마다 여러 번 주거나 --all close|keep으로 모두 같게 정합니다.`,
    ),
  E32: (role) => fail('E32', `'${role}'을 닫기(--close)와 남기기(--keep)에 함께 주었습니다. 하나만 고르세요.`),
  E33: (role, why, after, unsure) => fail('E33', `'${role}'의 ${notClosed(unsure)}: ${why}. ${after}`),
  E34: () => fail('E34', '--all은 close 또는 keep입니다.'),
  E27: (field, count, detail) =>
    fail(
      'E27',
      `--${field}: ${LIMITS[field]}자 이하로 짧게 쓰세요(지금 ${count}자). 핵심 설명은 --${detail}, 선택지는 --option/--item, 상세 근거는 --ref로 분리합니다.`,
    ),
  E28: () =>
    fail(
      'E28',
      `정할 것에는 짧은 제목 --title(${LIMITS.title}자 이하)과 짧은 추천 --recommend(${LIMITS.recommend}자 이하)가 있어야 합니다. 물음·근거는 --text, 기다리는 일은 --waiting에 씁니다.`,
    ),
  E44: () =>
    fail(
      'E44',
      '한 정할 것에는 --option과 --item을 함께 쓸 수 없습니다. 하나를 고르는 일이면 --option, 여러 항목을 묶으면 --item만 씁니다.',
    ),
  E45: (flag, nth) =>
    fail('E45', `--${flag} ${nth}번째 값의 꼴이 맞지 않습니다. "${FORMS[flag]}"으로 씁니다.`),
  E46: (flag) => fail('E46', `--${flag}은 비워 둘 수 없습니다.`),
  // Tracks: a member line is a work branch.
  E47: () =>
    fail(
      'E47',
      '새 트랙에는 --session과 --branch가 모두 필요합니다. 브랜치를 열 만큼 이어지지 않는 단발 일은 트랙으로 띄우지 말고 에이전트에 맡기세요. 있던 트랙을 이어 가려면 --role만 주세요.',
    ),
  E48: (branch) =>
    fail(
      'E48',
      `브랜치 이름 '${branch}'을 줄 이름으로 쓸 수 없습니다(40자 초과, 금지 기호, 또는 이미 있는 이름). --role로 줄 이름을 따로 주세요.`,
    ),
  // own: the line that has it is of the TF it was asked for; more: what is said after it.
  E49: (track, holder, own = false, more = '') =>
    fail(
      'E49',
      `'${trackOf(track)}'는 이미 관리 TF '${holder.tf.title}'의 ${holder.member ? `'${holder.name}'` : holder.name}가 쓰고 있습니다. 한 브랜치는 한 트랙입니다. 이 TF의 트랙을 이어 가려면 spawn --role <줄>입니다.${own ? ' 그 줄의 대화를 바꾸려면 먼저 vacate --role <줄>입니다.' : ''}${more}`,
    ),
  E50: (m, { state, resumable }) => {
    const on =
      resumable === false
        ? ''
        : state === 'closed' || state === 'crashed'
          ? `그 대화를 이으려면 recall --role ${m.role} --why <까닭>이고, `
          : '이어 시키려면 그 대화에 보내고, ';
    fail('E50', `'${m.role}'에는 이미 대화가 있습니다(${m.host}:${m.id}, ${stateName(state)}). ${on}새 대화로 바꾸려면 먼저 vacate --role ${m.role}${resumable === false ? ' --discard' : ''}로 닫으세요.`);
  },
  E51: () =>
    fail(
      'E51',
      '트랙에는 끝남을 적지 않습니다. 끝난 일이면 구성원이 recap으로 마감 저장을 하고, 끝나지 않은 채 빼려면 remove입니다.',
    ),
  E52: () =>
    fail(
      'E52',
      '그 대화는 메인에 있습니다. 자기 작업 브랜치를 먼저 선언한 뒤(branch create) 다시 하세요.',
    ),
  E53: (role) =>
    fail(
      'E53',
      `'${role}' 줄에 작업 브랜치가 없습니다. 그 대화가 자기 브랜치를 선언하면(branch create) 줄에 적힙니다.`,
    ),
  E54: (place, track) =>
    fail('E54', `이 대화는 지금 '${place}'에 있습니다. 트랙 '${trackOf(track)}'로 돌아온 뒤 쉬세요.`),
  E55: (track) =>
    fail(
      'E55',
      `트랙 '${trackOf(track)}'의 마지막 저장이 이 대화의 것이 아니거나 다음이 없습니다. next를 주어 저장한 뒤 다시 하세요.`,
    ),
  // role (E56, E57, E68): the line, when its manager asked.
  E56: (at, role) =>
    fail(
      'E56',
      `마지막 저장(${at}) 뒤에 한 일이 있어 쉬지 않았습니다. 저장한 뒤 다시 하세요. 관리 스크립트는 다른 명령과 묶지 말고 따로 부르세요.${role ? discardText(role) : ''}`,
    ),
  E57: (role) =>
    fail(
      'E57',
      `마지막 저장 뒤에 한 일이 있는지 대화 기록에서 읽지 못해 쉬지 않았습니다. 한 번 더 저장한 뒤 다시 하세요.${role ? discardText(role) : ''}`,
    ),
  E58: (track) =>
    fail(
      'E58',
      `트랙 '${trackOf(track)}'에 다시 볼 날짜가 없습니다. todo add에 due를 주어 넣은 뒤 다시 하세요. 답을 기다리면 답이 없을 때 다시 볼 날짜입니다.`,
    ),
  E59: (track, count) =>
    fail(
      'E59',
      `트랙 '${trackOf(track)}'에 기한 지난 작업 todo가 ${count}건 있습니다. done·defer·drop으로 정리한 뒤 다시 하세요.`,
    ),
  E61: (role) => fail('E61', `'${role}'의 대화가 턴을 돌고 있습니다. 쉴 때 다시 하세요.`),
  E62: (role, names) =>
    fail('E62', `'${role}'에 백그라운드 일이 돌고 있어 닫지 않았습니다: ${names.join(', ')}. 끝난 뒤 다시 하세요.${discardText(role)}`),
  E63: (role, why) =>
    fail(
      'E63',
      `'${role}'에 백그라운드 일이 도는지 알 수 없어 닫지 않았습니다(${why}). 그 대화에 말을 보내 한 턴을 돌린 뒤 다시 하세요.${discardText(role)}`,
    ),
  E64: (role, place) =>
    fail(
      'E64',
      `'${role}'의 대화는 지금 '${place}'에 있습니다. 그 일을 트랙으로 옮기려면 add, 명단에서 빼려면 remove입니다.`,
    ),
  E66: (above) =>
    fail(
      'E66',
      `위의 관리 TF '${above.title}'의 권한이 project라 그보다 넓은 full로 열 수 없습니다. --permission을 빼면 위와 같은 권한으로 열립니다.`,
    ),
  // did: what was not done; how: what to do first.
  E67: (tf, did, how) =>
    fail('E67', `이 트랙 아래의 관리 TF '${tf.title}'(${tf.name})가 열려 있어 ${did} 않았습니다. ${how}`),
  E68: (tf, lines, role) =>
    fail(
      'E68',
      `아래 관리 TF '${tf.title}'에 대화가 붙은 트랙이 있어 쉬지 않았습니다: ${lines.map((m) => `'${m.role}'`).join(', ')}. 먼저 ${role ? `'${role}'의` : '이'} 대화에서 wait --role <줄>로 하나씩 쉬게 하거나 remove --close <줄>로 닫으세요.${role ? discardText(role) : ''}`,
    ),
  E71: (tf, { role, due }, late) =>
    fail(
      'E71',
      late.length
        ? `아래 관리 TF '${tf.title}'에 기한 지난 작업 todo가 있어 쉬지 않았습니다: ${late.map((l) => `'${l.role}'(name: "${l.session}", branch: "${l.branch}", ${l.overdue}건)`).join(', ')}. 이 대화에서 todo done·defer·drop에 그 name과 branch를 주어 먼저 정리한 뒤 다시 하세요.`
        : `아래 관리 TF '${tf.title}'의 트랙 '${role}'를 ${due}에 다시 봐야 하는데 이 트랙에는 그 날짜까지 다시 볼 todo가 없어 쉬지 않았습니다. todo add에 due를 ${due} 또는 그 전으로 주어 넣은 뒤 다시 하세요.`,
    ),
  E69: (tf, above) =>
    fail(
      'E69',
      `이 대화는 트랙 '${above.member.role}'에서 떨어져 있어 관리 TF '${tf.title}'를 관리하지 않습니다. 줄이 비어 있으면 join --name ${above.tf.name}로 돌아오세요.`,
    ),
  E72: (tf, member) =>
    fail(
      'E72',
      `이 대화는 관리 TF '${tf.title}'의 구성원 '${member.role}'이고 그 줄에 트랙(작업 브랜치)이 없어 그 아래에 관리 TF를 열 수 없습니다. 자기 브랜치를 선언하면(branch create) 줄에 적힙니다. 그런 뒤 다시 하세요.`,
    ),
  E70: (empty) =>
    fail(
      'E70',
      `정할 것을 올리지 않았습니다. 빈 칸: ${empty.join(' · ')}. 하나에 한 가지씩 여러 번 줄 수 있습니다.`,
    ),
  // The contract of a subcontracted track (core/contract.mjs).
  E73: () =>
    fail(
      'E73',
      '--input은 받지 않습니다. 띄우지 않았습니다. 설명(--prompt)에는 무슨 일이 있었는지, 사용자 말씀 원문, 볼 자료를 적습니다. 그 가운데 이 계약의 근거로 삼은 말씀은 --words에도 적습니다. --words는 맡은 대화가 자기 글을 낼 때까지 보이지 않습니다.',
    ),
  // role: the track whose contract is not agreed on; joining: the TF asked for is its manager's, not this conversation's.
  E74: ({ role, stage, next, joining }) =>
    fail(
      'E74',
      `${joining ? '이 TF의 관리자가 맡은 트랙' : '이 트랙'} '${role}'의 계약이 합의 전(${stage})이라 새 하청을 받지 않았습니다. ${next}.`,
    ),
  E75: (role) => fail('E75', `'${role}'에는 계약이 없습니다. 계약이 들어오기 전에 맡겼거나 영입한 트랙입니다.`),
  E76: (agreed) =>
    fail(
      'E76',
      `맡은 쪽이 이미 글을 내어 고치지 않았습니다. ${agreed ? '바뀐 것은 합의를 풀고 말하세요: --reopen <무엇이 바뀌나>.' : '다른 점은 합친 글에 답하며 말하세요: --disagree <무엇이 다른가>.'}`,
    ),
  // n: the last merged contract; differs: how the document is not it.
  E77: ({ role, n, differs }) =>
    fail(
      'E77',
      differs
        ? `문서가 합친 글 ${n}과 다릅니다(${differs}). 합의하지 않았습니다. 문서를 고친 것이 맞으면 맡은 대화가 merge로 다시 합치게 --disagree로 알리세요.`
        : `합친 글이 ${n}로 바뀌었습니다. 합의하지 않았습니다. contract --role ${role}로 다시 읽으세요.`,
    ),
  E78: (what) => fail('E78', `쓰지 않았습니다. ${what}`),
  // did: what was not done ('띄우지' or '묶지').
  E79: (empty, did) =>
    fail(
      'E79',
      `맡기는 쪽의 계약이 비어 ${did} 않았습니다. 빈 칸: ${empty.map((key) => `${FIELD_NAME[key]}(--${key})`).join('·')}. 끝나면 나와 있을 것(--output), 근거로 삼은 사용자 말씀 원문(--words), 아직 모르는 것(--unknown), 하지 않을 것(--exclusions)을 주세요. 없으면 "없음"이라고 적습니다. 맡은 대화가 자기 글을 낼 때까지 보이지 않습니다.`,
    ),
  E80: (track) =>
    fail(
      'E80',
      `작업 브랜치 '${trackOf(track)}'에 문서가 없어 계약을 맺을 수 없습니다. 묶지 않았습니다. 그 대화가 branch create로 목표와 일하는 예상 과정을 적어 문서를 붙인 뒤 다시 하세요.`,
    ),
  // Taking out a track that has not ended (remove --close).
  E81: (role) =>
    fail(
      'E81',
      `'${role}'을 내보내지 않았습니다. 이렇게 씁니다: remove --close ${role} --end <끝남|흡수됨 --into <트랙이나 일>|그만둠> --reason <한 줄>. 끝나지 않은 일은 내보내지 않습니다. 브랜치를 연 채 명단에서만 빼려면 remove --keep ${role}.`,
    ),
  E82: (role, what) =>
    fail('E82', `'${role}'을 내보내지 않았습니다. ${what}. 남길 일이면 그 대화에 저장하게 하고, 버려도 되면 --discard를 붙여 다시 부르세요.`),
  E83: (role, count, { session, branch }) =>
    fail(
      'E83',
      `'${role}'을 내보내지 않았습니다. 기한 지난 작업 todo가 ${count}건 있습니다. todo done·defer·drop에 name: "${session}", branch: "${branch}"를 주어 정리한 뒤 다시 하세요.`,
    ),
  E88: (role) => fail('E88', `wait에는 --discard가 없습니다. 바꾸지 않았습니다. vacate --role ${role} --discard를 쓰세요.`),
  E87: (role, { why, unsure }) =>
    fail(
      'E87',
      unsure
        ? `'${role}'이 휴면이 되었는지 확인하지 못했습니다: ${why}. 관리자의 다음 턴에 다시 맞춥니다.`
        : `'${role}'을 휴면으로 두지 못했습니다: ${why}. 대화는 켜 두었고 관리자의 다음 턴에 다시 합니다.`,
    ),
  // Bringing an old conversation back (recall).
  E85: (why) => fail('E85', `불러오지 않았습니다. ${why}`),
  E86: (m, state) =>
    fail(
      'E86',
      `'${m.role}'은 다른 대화가 맡고 있습니다(${address(m)}, ${state}). 한 트랙에 대화 둘을 두지 않습니다. 그래도 불러오려면 먼저 vacate --role ${m.role}로 닫으세요.`,
    ),
  E84: (address) =>
    fail('E84', `이 TF의 명단과 이력에 없는 대화입니다: ${address}. 떠 있는 대화를 묶으려면 add입니다.`),
  // Taking in an open TF (영입): asked for with add --with-tf, answered with accept or decline. Either manager may read these, so the
  // TFs are named; none says what the one who asked wrote. upper: the TF that asks.
  E89: (tf, above, manager) =>
    fail(
      'E89',
      `관리 TF '${tf.title}'는 이미 관리 TF '${above.tf.title}' 아래에 있어 영입할 수 없습니다. 옮기려면 그 TF의 관리자(${manager})가 먼저 remove --keep ${above.member?.role ?? trackOf(tf.under)}로 떼어야 합니다.`,
    ),
  E90: (upper, tf) =>
    fail('E90', `관리 TF '${upper.title}'는 관리 TF '${tf.title}'의 아래에 있어 영입할 수 없습니다. 서로가 서로의 아래가 됩니다.`),
  E91: (upper, tf) =>
    fail(
      'E91',
      `관리 TF '${upper.title}'의 권한은 project인데 관리 TF '${tf.title}'의 권한은 full이라 영입할 수 없습니다. 열린 TF의 권한을 바꾸는 명령은 없습니다. 필요하면 사용자에게 물으세요.`,
    ),
  E92: () => fail('E92', `이 대화가 메인에 있어 수락하지 못했습니다. TF를 달 트랙이 없습니다. ${MOVE_AND_AGAIN}`),
  // label: the goal of a branch that has an end; null: whether it has one is not known.
  E93: (track, label) =>
    fail(
      'E93',
      `이 대화가 있는 브랜치 '${trackOf(track)}'${label === null ? '가 끝이 있는지 알 수 없어' : `는 끝이 있어(목표: ${label})`} 수락하지 못했습니다. 과제 하나의 브랜치에 달면 그 과제를 끝낼 때 이 TF를 먼저 닫아야 합니다. 요청은 그대로 있습니다. TF 전체를 맡는 브랜치이면 --whole-tf를 더해 다시 부르고, 아니면 이렇게 한 뒤 다시 부르세요: ${MOVE_FIRST}`,
    ),
  // starting: it is still being started; else it went over to another conversation (to: which, when that is known).
  E94: ({ starting = false, to = null }) =>
    fail(
      'E94',
      starting
        ? '그 대화는 아직 띄우는 중입니다. 첫 턴이 끝난 뒤 다시 부르세요.'
        : `그 대화는 새 대화로 넘어갔습니다${to ? `: ${address(to)}` : ''}. 요청하지 않았습니다. 새 대화가 켜진 뒤 그 주소로 다시 부르세요.`,
    ),
  E95: () =>
    fail(
      'E95',
      '그 대화가 지금 관리하는 열린 TF가 없어 요청하지 않았습니다. 관리자가 바뀌었으면 대화 목록에서 지금 관리자를 찾으세요. 대화 하나만 묶으려면 --with-tf를 빼세요.',
    ),
  E96: (upper, { role }, manager) =>
    fail(
      'E96',
      `관리 TF '${upper.title}'에 같은 브랜치의 빈 줄 '${role}'이 있어 수락하지 못했습니다. 요청은 그대로 있습니다. 그 관리자(${manager})에게 remove --keep ${role}로 빼 달라고 한 뒤 다시 부르세요.`,
    ),
  // upper: none when the one who asked takes it back.
  E97: (upper = null, manager = null) =>
    fail(
      'E97',
      upper
        ? `관리 TF '${upper.title}'가 이 TF에 남긴 영입 요청이 없습니다. 거뒀거나 이미 답했거나, 어느 한 TF가 닫힌 적이 있습니다. 필요하면 그 관리자(${manager})에게 물으세요.`
        : '그 대화의 TF에 남긴 영입 요청이 없습니다. status에서 남은 요청을 보세요.',
    ),
  E98: (upper, name, manager) =>
    fail(
      'E98',
      `줄 이름 '${name}'을 관리 TF '${upper.title}'에서 쓸 수 없어 수락하지 못했습니다. 요청은 그대로 있습니다. 그 관리자(${manager})에게 --role로 다른 이름을 주어 다시 요청해 달라고 하세요.`,
    ),
  E99: (track) =>
    fail(
      'E99',
      `이 대화가 있는 브랜치 '${trackOf(track)}'에 전에 맺은 계약이 남아 있어 수락하지 못했습니다. 여기에 달면 저장과 마감이 그 계약에 걸립니다. ${MOVE_AND_AGAIN}`,
    ),
  // track: the work branch, when its line is gone.
  E60: (role, track) =>
    fail(
      'E60',
      `'${role ?? trackOf(track)}'에는 지금 대화가 없습니다. 이어 가려면 ${spawnOn(role, track)} --prompt <첫 지시>입니다.`,
    ),
};
export const spawnOn = (role, track) =>
  role === undefined ? `spawn --session ${track.session} --branch ${track.branch}` : `spawn --role ${role}`;
// How a line whose conversation cannot take a message goes on from the records; on: that conversation is on it still; lost: it
// cannot be turned on again, and what it left unsaved cannot be told.
export const spawnAfter = (role, track, { on, lost = false, script = '' }) =>
  `${on ? `${script}vacate --role ${role}${lost ? ' --discard' : ''} 다음 ` : ''}${script}${spawnOn(role, track)} --prompt <첫 지시>`;
// A conversation that was not closed, as far as is known.
export const notClosed = (unsure) => (unsure ? '대화가 닫혔는지 확인하지 못했습니다' : '대화를 닫지 못했습니다');
// The way out for a conversation that is of no use any more; the line and a TF below it stay.
const discardText = (role) =>
  ` 그 대화를 더 쓸 수 없으면 vacate --role ${role} --discard로 떼고(저장하지 않은 일은 버려짐) spawn --role ${role}로 새 대화를 붙이세요.`;
// What to do first about an open TF below a line that is to go (E67).
export const closeBelow = (m, { keep = true } = {}) =>
  vacant(m)
    ? `그 줄에 대화가 없습니다. 먼저 spawn --role ${m.role}로 대화를 붙여 close --all close로 그 TF를 닫게 한 뒤 다시 하세요.`
    : `먼저 '${m.role}'의 대화에 close --all close로 그 TF를 닫게 하세요.${keep ? ` 대화와 아래 TF를 함께 남기려면 --keep ${m.role}.` : ''}${discardText(m.role)}`;
// How the values of the repeated flags are written (status prints them back the same way).
const FORMS = {
  option: '[* ]선택지[ | 짧은 영향]',
  item: '항목 | 핵심 이유 | 추천안[ | 대안]',
  ref: '[라벨|]경로 또는 URL',
  target: '[라벨|]경로 또는 URL',
};
const CHOICES =
  'remove --close <줄> --end <까닭> --reason <한 줄>: 브랜치를 끝내고 대화를 닫고 뺌 · remove --keep <줄>: 명단에서만 풀고 대화와 브랜치는 그대로 둠.';
export const LEFT = { close: 'closed', keep: 'kept' };
export const W1 =
  '이 컴퓨터에서는 Codex 기본 샌드박스로 셸이 돌지 않습니다(codex sandbox 확인 실패). project 권한이면 구성원이 보고 스크립트를 못 돌립니다. full을 권합니다.';

const tfRoot = (project) => noSymlink(path.join(locations(project).root, 'tf'));
export const tfDir = (project, name) => path.join(tfRoot(project), validName(name));
export const boardFile = (project, name) => path.join(tfDir(project, name), 'board.html');
const nowIso = () => new Date().toISOString();
const trackOf = (m) => `${m.session}/${m.branch}`;

// Every TF of the project, by name. A broken tf.json is moved aside and told (readState).
export function allTfs(project) {
  const root = tfRoot(project);
  let names;
  try {
    names = fs.readdirSync(root, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  return names
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => {
      try {
        validName(d.name);
      } catch {
        return null;
      }
      return readState(path.join(root, d.name, 'tf.json'), null);
    })
    .filter((tf) => tf && typeof tf === 'object' && tf.name)
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}
// The lines whose conversation still has its place (one being closed too), and the members among them.
export const seated = (tf) => (tf.members || []).filter((m) => !m.removed_at);
export const current = (tf) => seated(tf).filter((m) => m.closing?.kind !== 'end');
// A line with no conversation on it and none being started.
export const vacant = (m) => !m.id && !m.slot;
const isOpen = (tf) => tf.status === 'open';
const is = (who, { host, id }) => Boolean(id) && who?.host === host && who.id === id;
const sameTrack = (a, b) => a.session === b.session && a.branch === b.branch;
// ── Who is where ── (tfs: every TF of the project, allTfs)
// The track an open TF is below: {tf: the TF above, member: that track's line, null when it is gone}. null when it is a
// TF of its own: none is written, or that TF is not open.
export function lineAbove(tfs, tf) {
  const above = isOpen(tf) && tf.under ? tfs.find((t) => isOpen(t) && t.name === tf.under.tf) : null;
  return above ? { tf: above, member: seated(above).find((m) => sameTrack(m, tf.under)) || null } : null;
}
// Whether a TF is `top` or below it, however far down; a line that is gone is a step up too.
function isBelow(tfs, tf, top) {
  const seen = new Set();
  for (let at = tf; at && !seen.has(at); at = lineAbove(tfs, at)?.tf) {
    if (at === top) return true;
    seen.add(at);
  }
  return false;
}
// The manager of a TF now, {host, id}: its own, or the conversation on the track above. null while it waits: that line
// has none, one being started, or one that manages a TF of its own already, or the line is gone.
export function managerOf(tfs, tf) {
  const above = lineAbove(tfs, tf);
  if (!above) return tf.manager;
  const m = above.member;
  if (!m?.id || m.slot || tfs.some((t) => isOpen(t) && !lineAbove(tfs, t) && is(t.manager, m))) return null;
  return { host: m.host, id: m.id };
}
// The open TF below a track that has a line, or null.
export const below = (tfs, track) =>
  tfs.find((t) => t.under && sameTrack(t.under, track) && lineAbove(tfs, t)?.member) || null;
// The same, asked by what is to be done to a work branch; none when the TF records cannot be read.
export const belowTrack = (project, track) => quietly(() => below(allTfs(project), track)) || null;
// Whether the conversation on a line rests there, asleep.
export const isResting = (m) => Boolean(m.id) && m.rest?.of === address(m);
// Whether a line is on its way to that: its conversation is to be put to sleep, not closed.
export const toRest = (project, m) => m.closing?.kind === 'wait' && !m.closing.close && Boolean(tfRestCommand(project, m.host));
// The lines of a TF with a conversation on them or being started, but for one at rest.
export const busy = (tf) => seated(tf).filter((m) => !vacant(m) && !isResting(m));
// Every place of one conversation: manages, the open TF it manages; member {tf, member}, the open TF it is a member of
// (a line being closed too, a current one first); waits, an open TF that names it as manager and waits; closed, a
// closed TF it managed, only when it has none of these. null each when none.
export function seatsOf(tfs, host, id) {
  const me = { host, id },
    open = tfs.filter(isOpen),
    lines = open.flatMap((tf) => seated(tf).filter((m) => is(m, me)).map((member) => ({ tf, member }))),
    seats = {
      manages: open.find((tf) => is(managerOf(tfs, tf), me)) || null,
      member: lines.find(({ member }) => member.closing?.kind !== 'end') || lines[0] || null,
      waits: open.find((tf) => is(tf.manager, me) && !managerOf(tfs, tf)) || null,
    };
  const none = !seats.manages && !seats.member && !seats.waits;
  return { ...seats, closed: (none && tfs.find((tf) => !isOpen(tf) && is(tf.manager, me))) || null };
}
// The place that keeps a conversation out of this TF as a member: {tf, member} of another TF, or a TF it manages
// ({tf}; this one too, and one that names it as manager and waits). null for one that is a member here already.
export function otherSeat(tfs, tf, host, id) {
  const { manages, member } = seatsOf(tfs, host, id);
  if (member) return member.tf === tf ? null : member;
  return manages ? { tf: manages } : is(tf.manager, { host, id }) ? { tf } : null;
}
// Who takes what is for a TF's manager now: its manager, or while it waits the one of the TF above, as far up as it
// takes. {manager, tf: the TF it manages}, and when it went up {track: the track it went up by last, member: its line or null}.
function receiver(tfs, tf, by = {}) {
  const manager = managerOf(tfs, tf);
  if (manager) return { manager, tf, ...by };
  const above = lineAbove(tfs, tf);
  return receiver(tfs, above.tf, { track: tf.under, member: above.member });
}
export const managerNow = (tfs, tf) => receiver(tfs, tf).manager;
// The same as an address, for the TF of a name; null when it cannot be told.
export const managerAddress = (project, name) =>
  quietly(() => {
    const tfs = allTfs(project),
      tf = tfs.find((t) => t.name === name);
    return tf ? address(managerNow(tfs, tf)) : null;
  }) || null;
// The same for one TF at hand: the others are read only when it is below another.
const around = (project, tf) => (tf.under ? allTfs(project) : [tf]);
const managerIn = (project, tf) => managerOf(around(project, tf), tf);
// The track of an open TF a conversation is on, or was on: {title: that TF's, manager: who manages it now (its address), role: the
// line's name, null when the track has no line any more, session, branch}, or null. For what the sender of a message is told.
export const trackOfConversation = (project, who) =>
  quietly(() => {
    const tfs = allTfs(project),
      was = (m) => (m.previous || []).some((entry) => is(parsePreviousRef(entry, m.host), who)),
      on = (test) => tfs.filter(isOpen).flatMap((tf) => seated(tf).filter(test).map((m) => ({ tf, m })))[0],
      told = () => {
        const [last] = tfs
          .filter(isOpen)
          .map((tf) => ({ tf, e: H.historyOf(project, tf.name).findLast((e) => e.branch && H.partiesOf(e).includes(address(who))) }))
          .filter(({ e }) => e)
          .sort((a, b) => String(b.e.at || '').localeCompare(String(a.e.at || '')));
        if (!last) return null;
        const { track_id, session, branch } = last.e,
          line = seated(last.tf).find((m) => m.track_id === track_id) || current(last.tf).find((m) => branch && sameTrack(m, last.e));
        return { tf: last.tf, m: line || { role: null, session, branch } };
      },
      found = on((m) => is(m, who)) || on(was) || told();
    if (!found) return null;
    const { tf, m } = found;
    return { title: tf.title, manager: address(managerNow(tfs, tf)), role: m.role, session: m.session, branch: m.branch, on: is(m, who) && !m.slot };
  }) || null;
// The title of the closed TF a conversation was last a member of, or ''.
export const closedTfOf = (project, who) =>
  quietly(() => {
    const [last] = allTfs(project)
      .filter((tf) => !isOpen(tf) && H.historyOf(project, tf.name).some((e) => H.partiesOf(e).includes(address(who))))
      .sort((a, b) => String(b.closed_at || '').localeCompare(String(a.closed_at || '')));
    return last?.title;
  }) || '';
// The lines with a contract of the open TF a conversation manages, by name.
export const tracksBelow = (project, { host, id }) =>
  quietly(() => {
    const tf = seatsOf(allTfs(project), host, id).manages;
    return tf ? current(tf).filter((m) => contractOf(project, m)).map((m) => m.role) : [];
  }) || [];
// The contract of a line, {contract, state, text}, or null.
export const contractOf = (project, { session, branch }) =>
  branch ? contractState({ dir: path.join(locations(project).topics, validName(session)), branch }) : null;
// A new line in a TF below a track: refused while the contract of that track was never agreed on (E74). Returns what is
// said when it was and has been reopened since ('' else).
export function requireAgreed(project, tfs, tf, { joining = false } = {}) {
  const above = lineAbove(tfs, tf),
    state = above?.member ? contractOf(project, above.member)?.state : null;
  if (!state) return '';
  const { role } = above.member;
  if (state.error) fail('E74', `${state.error}. 새 하청을 받지 않았습니다.`);
  if (!state.everAgreed) {
    const next = joining ? '그 계약이 합의된 뒤 다시 하세요' : nextStep(state, address(managerNow(tfs, above.tf)));
    E.E74({ role, stage: stageText(state), next, joining });
  }
  return state.stage === 'agreed'
    ? ''
    : `트랙 '${role}'의 계약은 풀려 있습니다: ${state.why}. 바뀐 부분에 걸린 하청이면 주지 마세요.`;
}
export const trackDocument = (project, { session, branch }) =>
  optionalRead(docFile(path.join(locations(project).topics, validName(session)), branch));
// Whether one of these conversations ({host, id}: one and those it replaced) manages an open TF. A TF that cannot be
// read is no answer here.
export const managesOpen = (project, chain) =>
  Boolean(
    quietly(() => {
      const tfs = allTfs(project);
      return chain.some(({ host, id }) => seatsOf(tfs, host, id).manages);
    }),
  );
// manager as the file says it, brought in line with the line above.
const misnamed = (tfs, tf) => {
  const manager = isOpen(tf) && managerOf(tfs, tf);
  return manager && !is(tf.manager, manager) ? manager : null;
};
// The TF that was to go below a line (adopt) and did not: cut off after the line was written, or while it was taken off again.
function unfilled(tfs, tf, m) {
  if (!m.adopted || !m.id || m.slot) return null;
  const lower = tfs.find((t) => isOpen(t) && t.name === m.adopted.tf);
  return lower && !lineAbove(tfs, lower) && is(lower.manager, m) && !below(tfs, m) && !isBelow(tfs, tf, lower) ? lower : null;
}
function align(ctx) {
  for (const tf of ctx.tfs.filter(isOpen))
    for (const m of current(tf)) {
      const lower = unfilled(ctx.tfs, tf, m);
      if (!lower) continue;
      lower.under = { tf: tf.name, session: m.session, branch: m.branch };
      ctx.save(lower);
    }
  for (const tf of ctx.tfs) {
    const manager = misnamed(ctx.tfs, tf);
    if (!manager) continue;
    moveHolder(tf.manager, manager);
    ctx.save(tf);
  }
}
// The line a TF was below is gone (an older core took it off) and its last manager, who manages no other, goes on.
const letLoose = (tfs, tf, who) => {
  const above = lineAbove(tfs, tf);
  return Boolean(above) && !above.member && is(tf.manager, who) && !seatsOf(tfs, who.host, who.id).manages;
};
const loose = (tfs, who) => tfs.find((tf) => letLoose(tfs, tf, who)) || null;
// A conversation that works on (a turn of it, a management command): such a TF is its own from now on.
export function reclaim(ctx, who, tf = loose(ctx.tfs, who)) {
  if (!tf) return;
  delete tf.under;
  ctx.save(tf);
}
// The places of a conversation that works on, what the files say of them put right first; nothing is locked when
// nothing is to be done.
export function seatsNow(project, who) {
  const now = allTfs(project),
    seats = seatsOf(now, who.host, who.id);
  if (!(seats.manages ? misnamed(now, seats.manages) : loose(now, who))) return seats;
  return withTf(project, (ctx) => {
    reclaim(ctx, who);
    return seatsOf(ctx.tfs, who.host, who.id);
  });
}

// A new role name: one line, at most 40 characters, not the manager's name, none of the marks the radar
// reads (E6). Whether it is taken by another current member is asked where the member is known (taken()).
const RADAR_MARKS = /[=*>!:[\]]/;
const nameable = (role) =>
  typeof role === 'string' &&
  Boolean(role.trim()) &&
  !/[\r\n]/.test(role) &&
  role.trim().length <= 40 &&
  role.trim() !== MANAGER &&
  !RADAR_MARKS.test(role);
export function checkRole(role) {
  if (!nameable(role)) E.E6();
  return role.trim();
}
const taken = (tf, role) => current(tf).find((m) => m.role === role) || null;
// A role as the radar writes it: its runs of spaces are one _ (a line of the radar is split by spaces).
export const radarRole = (role) => String(role).trim().replace(/\s+/g, '_');
// The role a manager named, as the roster keeps it: a current member's name exactly, else the one current member
// whose radar form it is, whose track it is (<session>/<branch>), or whose work branch it is. Anything else (none, or
// more than one such member) comes back as given, trimmed, for the caller to refuse (E11). Every input that names a member goes through here; what follows uses the kept name.
export const roleName = (tf, given) =>
  typeof given === 'string' ? lineOf(current(tf), given)?.role || given.trim() : given;
// The line a manager named, for what may be about one being closed too (remove, address): a member first.
export const namedLine = (tf, given) => lineOf(current(tf), given) || lineOf(seated(tf), given);
function lineOf(lines, given) {
  const role = given.trim(),
    exact = lines.find((m) => m.role === role);
  if (exact) return exact;
  const ways = [
    (m) => radarRole(m.role) === radarRole(role),
    (m) => m.branch && trackOf(m) === role,
    (m) => m.branch === role,
  ];
  const like = ways.map((is) => lines.filter(is)).find((found) => found.length);
  return like?.length === 1 ? like[0] : null;
}
const oneLine = (value, label) => (value === undefined || value === null ? undefined : line(String(value), label));
// A short board field: one line within its cap (E27), counted in characters as the page shows them.
const short = (value, field, detail) => {
  const text = line(String(value), field);
  const count = [...text].length;
  if (count > LIMITS[field]) E.E27(field, count, detail);
  return text;
};
// The long text of an ask or a member line: any number of lines, never empty.
const prose = (value, flag) => {
  const text = String(value ?? '').replace(/\r\n?/g, '\n').trim();
  if (!text) E.E46(flag);
  return text;
};
// The values of a repeated flag, each read by `read` (null: not in its form, E45).
const each = (values, flag, read) =>
  [values].flat().map((value, i) => read(String(value ?? '').trim()) || E.E45(flag, i + 1));
const flat = (value) => value.replace(/\s*[\r\n]+\s*/g, ' ');
// Split at the first '|' only: [before, after], after undefined with no '|'.
const halves = (value) => {
  const i = value.indexOf('|');
  return i < 0 ? [value] : [value.slice(0, i).trim(), value.slice(i + 1).trim()];
};
const optionsOf = (values) =>
  each(values, 'option', (value) => {
    const rec = /^\*(\s|$)/.test(value);
    const [label, note] = halves(flat(rec ? value.slice(1).trim() : value));
    return label ? { label, ...(note ? { note } : {}), rec } : null;
  });
const itemsOf = (values) =>
  each(values, 'item', (value) => {
    const cells = flat(value).split('|').map((c) => c.trim());
    const [name, why, rec, alt] = cells;
    return (cells.length === 3 || cells.length === 4) && name && rec ? { name, why, rec, ...(alt ? { alt } : {}) } : null;
  });
// What the user decides from beside the recommendation: every ask says both (E70), one thing in each value.
const SAID = {
  settles: '--settles(추천대로 하면 정해지는 것)',
  unknown: '--unknown(모르는 것 가운데 선택을 바꿀 수 있는 것. 없으면 "없음")',
};
const saidOf = (o) => {
  const said = Object.keys(SAID).map((flag) => [flag, [o[flag]].flat().map((v) => flat(String(v ?? '').trim()))]);
  const empty = said.filter(([, values]) => values.some((v) => !v)).map(([flag]) => SAID[flag]);
  if (empty.length) E.E70(empty);
  return Object.fromEntries(said);
};
const refsOf = (values, flag = 'ref') =>
  each(values, flag, (value) => {
    const [a, b] = halves(value);
    const label = b === undefined ? '' : a,
      path = b === undefined ? a : b;
    return path ? { ...(label ? { label: line(label, flag) } : {}), path: line(path, flag) } : null;
  });
const given = (value) => value !== undefined && value !== null && String(value).trim() !== '';

// The open TF line on a work branch, else the manager there: {tf, name: the role or '관리자', member (null for the
// manager)}, or null. but: a manager there that does not count.
function holderOf(tfs, track, project, but = null) {
  const open = tfs.filter(isOpen);
  for (const tf of open) {
    const member = current(tf).find((m) => sameTrack(m, track));
    if (member) return { tf, name: member.role, member };
  }
  for (const tf of open) {
    const manager = managerOf(tfs, tf);
    if (but && is(manager, but)) continue;
    const at = manager?.id ? placeOf(project, manager.host, manager.id) : null;
    if (at?.session === track.session && at.at === track.branch) return { tf, name: MANAGER, member: null };
  }
  return null;
}
// The work branch each line without one can have: the one its conversation is on when that is open and no other line or
// manager is there (two such lines on one branch: neither).
const bare = (tf) => seated(tf).filter((m) => !m.branch);
function homesOf(project, tfs, tf) {
  if (!isOpen(tf) || !bare(tf).length) return new Map();
  const places = new Map();
  for (const m of tfs.filter(isOpen).flatMap(bare)) {
    const place = m.id ? placeOf(project, m.host, m.id) : null;
    if (place?.at && place.at !== 'main') places.set(m, { session: place.session, branch: place.at });
  }
  const count = (track) => [...places.values()].filter((p) => trackOf(p) === trackOf(track)).length;
  const alone = bare(tf).filter((m) => {
    const track = places.get(m);
    return track && count(track) === 1 && !holderOf(tfs, track, project);
  });
  return new Map(alone.map((m) => [m, places.get(m)]));
}
// Lines written before tracks are marked, and get the work branch they can have.
function markLegacy(project, tfs, tf) {
  const homes = homesOf(project, tfs, tf);
  if (isOpen(tf)) for (const m of bare(tf)) Object.assign(m, { legacy: true }, homes.get(m));
}
// The lines older cores let go go out of the file, once a copy of it as it was is in .head/backup/ (the first one
// stays). No copy: they stay too.
function dropReleased(project, tf) {
  if (!(tf.members || []).some((m) => m.removed_at)) return;
  const backup = path.join(locations(project).root, 'backup', `tf-${validName(tf.name)}-before-tracks.json`);
  try {
    noSymlink(backup);
    fs.mkdirSync(path.dirname(backup), { recursive: true });
    fs.copyFileSync(path.join(tfDir(project, tf.name), 'tf.json'), backup, fs.constants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code !== 'EEXIST') {
      console.error(`head-context: 풀린 줄을 백업하지 못해 지우지 않았습니다: ${error.message}`);
      return;
    }
  }
  tf.members = seated(tf);
}
// withTf: everything that changes TF records, under one lock. fn gets {project, tfs, get(name), save(tf),
// render(tf)}: save writes tf.json and draws its board, render only draws the board (a
// command-line turn started or ended). What a comparison of the roster cannot tell its history (core/tf-history.mjs) is
// handed in: by, who makes the changes ({who, address}); why(track_id, {...}), as changes there takes it. Saved and rendered after fn returns, a TF that goes below a line after the
// one with that line, and one that is its own again before it: cut off between the two there is the line and no under, and
// the next one here fills it in when the TF was put there as it was (align). One that cannot be written puts the ones
// written before it back as they were, and none of it is in the history.
export function withTf(project, fn) {
  const root = tfRoot(project);
  fs.mkdirSync(root, { recursive: true });
  return locked(path.join(root, '.all'), () => inTf(project, fn));
}
// The same with the lock held already.
function inTf(project, fn) {
  const tfs = allTfs(project);
  const disk = new Map(tfs.map((tf) => [tf.name, H.seen(tf)])),
    underOf = (tf) => JSON.stringify(tf.under ?? null),
    under0 = new Map(tfs.map((tf) => [tf.name, underOf(tf)]));
  const saved = new Map(),
    drawn = new Map(),
    whys = new Map();
  const ctx = {
    project,
    tfs,
    by: { who: 'tool' },
    why: (id, more) => whys.set(id, { ...whys.get(id), ...more }),
    get: (name) => tfs.find((t) => t.name === name) || null,
    add: (tf) => tfs.push(tf),
    save: (tf) => saved.set(tf.name, tf),
    render: (tf) => drawn.set(tf.name, tf),
  };
  align(ctx);
  const result = fn(ctx);
  align(ctx);
  // 0: no longer below a line, 1: as it was, 2: below one anew.
  const turn = (tf) => {
    const was = under0.get(tf.name) ?? 'null',
      now = underOf(tf);
    return now === was ? 1 : now === 'null' ? 0 : 2;
  };
  const undo = [],
    after = [];
  try {
    for (const tf of [...saved.values()].sort((a, b) => turn(a) - turn(b))) after.push(writeTf(tf));
  } catch (error) {
    for (const { name, back } of undo.reverse())
      try {
        back();
      } catch (failed) {
        console.error(`head-context: 관리 TF '${name}'의 명단을 되돌리지 못했습니다: ${failed.message}`);
      }
    throw error;
  }
  for (const done of after) done();
  for (const tf of drawn.values()) if (!saved.has(tf.name)) renderBoard(project, tf);
  return result;
  function writeTf(tf) {
    for (const m of seated(tf)) if (m.gone && m.gone.of !== address(m)) delete m.gone;
    markLegacy(project, tfs, tf);
    dropReleased(project, tf);
    tf.updated_at = nowIso();
    const why = (id) => ({ by: ctx.by, ...whys.get(id) }),
      keep = H.log(project, tf, { disk: disk.get(tf.name), why, at: tf.updated_at });
    const file = path.join(tfDir(project, tf.name), 'tf.json'),
      was = optionalRead(file);
    atomicJSON(file, tf);
    undo.push({ name: tf.name, back: () => (was ? atomicText(file, was) : fs.rmSync(file, { force: true })) });
    return () => {
      keep();
      renderBoard(project, tf);
    };
  }
}
// A member's turn ended: a rest that is over is ended, and its TF's board is drawn again. Not worth waiting for: when the records are held the next
// drawing catches up. Nothing for a conversation that is no member of an open TF.
export function boardTurn(project, { host, id }) {
  const mine = (tfs) => seatsOf(tfs, host, id).member;
  heldTf(project, (tfs) => mine(tfs), (ctx) => {
    const { tf, member } = mine(ctx.tfs) || {};
    if (!tf) return;
    if (!restOver(project, member)) return ctx.render(tf);
    endRest(member);
    ctx.save(tf);
  });
}
const drawNow = (project, name) => {
  const mine = (tfs) => tfs.find((t) => t.name === name);
  heldTf(project, mine, (ctx) => ctx.render(mine(ctx.tfs)));
};
// inTf when wanted(tfs) says so and the lock can be had at once.
function heldTf(project, wanted, fn) {
  if (!wanted(allTfs(project))) return;
  const held = hold(path.join(tfRoot(project), '.all'));
  if (!held) return;
  try {
    inTf(project, fn);
  } finally {
    held.release();
  }
}
// When the manager last saw the TF (seenOf), as a time of its records; 0 when it never did.
function seenUntil(project, tf) {
  const manager = managerIn(project, tf),
    seen = seenOf(project, tf, manager?.host, manager?.id);
  return Date.parse(seen?.tf_at || seen?.at) || 0;
}
// The closed tracks in recent that the manager has not seen yet.
const unseenTracks = (project, tf) => {
  const until = seenUntil(project, tf);
  return (tf.recent || []).filter((r) => r.track && Date.parse(r.at) > until);
};
// The newest RECENT lines, and beyond them the closed tracks not seen yet.
const pushRecent = (ctx, tf, kind, text, more = {}) => {
  tf.recent = [{ kind, text, at: nowIso(), ...more }, ...(tf.recent || [])];
  const unseen = new Set(unseenTracks(ctx.project, tf));
  tf.recent = tf.recent.filter((r, i) => i < RECENT || unseen.has(r));
};

// ②-1 promote (inside withTf). A member's TF is below its track, with no wider permission than the TF above. Returns
// the TF and whether anything changed.
export function promote(ctx, { name, title, goal, permission, host, id }) {
  validName(name);
  let tf = ctx.get(name);
  if (tf && letLoose(ctx.tfs, tf, { host, id })) reclaim(ctx, { host, id }, tf);
  const { manages, member: seat } = seatsOf(ctx.tfs, host, id);
  if (manages) return manages === tf ? { tf, changed: false } : E.E2(manages);
  if (tf && isOpen(tf)) {
    const above = lineAbove(ctx.tfs, tf);
    if (is(tf.manager, { host, id }) && above?.member) E.E69(tf, above);
    E.E3(tf, managerNow(ctx.tfs, tf));
  }
  const above = seat?.member.closing?.kind === 'end' ? null : seat;
  if (above && !above.member.branch) E.E72(above.tf, above.member);
  if (above?.tf.permission === 'project' && permission === 'full') E.E66(above.tf);
  // What was below a TF of this name before is not below this one.
  for (const t of ctx.tfs)
    if (t.under?.tf === name) {
      delete t.under;
      ctx.save(t);
    }
  const at = nowIso(),
    // One opened again keeps a narrower permission it had.
    allowed = permission || (above && (tf?.permission === 'project' ? 'project' : above.tf.permission)),
    under = above && { tf: above.tf.name, session: above.member.session, branch: above.member.branch };
  if (!tf) {
    tf = {
      version: 1,
      name,
      title: title ?? name,
      goal: goal ?? '',
      status: 'open',
      permission: allowed || 'full',
      manager: { host, id, since: at, previous: [] },
      ...(under ? { under } : {}),
      members: [],
      asks: [],
      recent: [],
      created_at: at,
      updated_at: at,
    };
    ctx.add(tf);
    ctx.save(tf);
    return { tf, changed: true };
  }
  // Closed: opened again with this conversation as its manager.
  tf.status = 'open';
  delete tf.closed_at;
  tf.manager = { host, id, since: at, previous: [] };
  delete tf.under;
  if (under) tf.under = under;
  if (title !== undefined) tf.title = title;
  if (goal !== undefined) tf.goal = goal;
  if (allowed) tf.permission = allowed;
  ctx.save(tf);
  return { tf, changed: true };
}
// ②-2 close: no member line is left. left(line): 'closed' | 'kept' | null, what became of its conversation.
export function close(ctx, tf, reason, left = () => null) {
  tf.status = 'closed';
  tf.closed_at = nowIso();
  delete tf.under;
  for (const m of seated(tf)) ctx.why(m.track_id, wayOut('TF 닫음', left(m), reason));
  tf.members = (tf.members || []).filter((m) => m.removed_at);
  tf.asks = [];
  pushRecent(ctx, tf, '끝남', reason ? `TF 닫음: ${reason}` : 'TF 닫음');
  ctx.save(tf);
}
// ②-3 add / C9 join: an existing conversation put on the track of the work branch it is on (place: placeOf): the line
// of this TF that has none, else a new line. On its line already: nothing changes. move (add): one that works on
// another line of this TF leaves that line waiting; without it that is refused. onNew(track): asked before anything is
// changed when it comes to a new line. Returns {member, fresh: whether the line is new, undo(ctx, tf): a new line taken
// off again, the one it left as it was}.
export function seat(ctx, tf, { role, host, id, place, how, move = false, onNew = () => {} }) {
  if (place.error) throw new Error(`그 대화의 작업 세션 기록을 읽지 못했습니다: ${place.error}`);
  if (place.at === 'main') E.E52();
  const track = { session: place.session, branch: place.at },
    own = current(tf).find((m) => m.host === host && m.id === id),
    holder = holderOf(ctx.tfs, track, ctx.project);
  // A line from before tracks: written again, it gets its branch (markLegacy).
  if (own && !own.branch && !holder) {
    ctx.save(tf);
    return { member: own, fresh: false };
  }
  if (own && holder?.member === own && (role === undefined || role === own.role)) return { member: own, fresh: false };
  // On another branch: as the manager of a TF below its line, it would leave that TF behind.
  const lower = own && move && holder?.member !== own && below(ctx.tfs, own);
  if (lower) E.E67(lower, '옮기지', closeBelow(own, { keep: false }));
  const free = holder?.tf === tf && holder.member && vacant(holder.member) && !closingKey(holder.member);
  if (holder && !free) E.E49(track, holder, holder.tf === tf && Boolean(holder.member));
  if (own && !move) E.E2(tf, own);
  const name = free ? null : trackRole(tf, { role, branch: track.branch });
  if (!free) onNew(track);
  const was = own && structuredClone(own);
  if (own) {
    ctx.why(own.track_id, { moved: { how: '다른 줄로 옮김' } });
    leave(own);
  }
  if (free) sit(holder.member, { host, id });
  const member = free ? holder.member : addMember(ctx, tf, { role: name, host, id, ...track, how });
  ctx.save(tf);
  const mine = (m) => m.host === host && m.id === id && sameTrack(m, track),
    left = (m) => vacant(m) && m.role === was?.role && sameTrack(m, was);
  const undo = (ctx, tf) => {
    for (const m of tf.members.filter(mine)) ctx.why(m.track_id, UNDONE);
    tf.members = tf.members.filter((m) => !mine(m)).map((m) => (left(m) ? was : m));
    ctx.save(tf);
  };
  return { member, fresh: !free, undo };
}
// ── Taking in an open TF (영입) ──
// A manager asks for it (add --with-tf) and the manager of that TF accepts: that manager gets a line here, and its TF, members, asks
// and board stay as they are. No contract is made.
// What a manager writes of it, as one line.
export const oneLineOf = (value) => flat(String(value ?? '')).trim();
// The requests of a TF that still stand: both TFs are open, and neither was opened again since. By the TF's name, so a new
// manager conversation (/clear) changes nothing.
export function requestsOf(tfs, tf) {
  const since = (t, at) => !(Date.parse(t.manager?.since) > Date.parse(at));
  return isOpen(tf)
    ? (tf.requests || []).filter((r) => {
        const lower = tfs.find((t) => isOpen(t) && t.name === r.tf);
        return lower && since(tf, r.at) && since(lower, r.at);
      })
    : [];
}
// The request to the TF of that name written anew, or (none given) taken away; the ones that no longer stand go too.
export function setRequest(ctx, tf, name, request = null) {
  const requests = [...requestsOf(ctx.tfs, tf).filter((r) => r.tf !== name), ...(request ? [request] : [])];
  if (requests.length) tf.requests = requests;
  else delete tf.requests;
  ctx.save(tf);
}
// adoptable: that TF, or why it cannot be; member: its line when it is below this TF already, else null.
export function adoptable(ctx, tf, who) {
  reclaim(ctx, who);
  const { manages: lower, member: own } = seatsOf(ctx.tfs, who.host, who.id);
  if (own?.member.slot) E.E94({ starting: true });
  if (!lower) E.E95();
  // First: a TF above this one may be below another itself, and taking it off there would not help.
  if (isBelow(ctx.tfs, tf, lower)) E.E90(tf, lower);
  const above = lineAbove(ctx.tfs, lower);
  if (above?.tf === tf) return { lower, member: above.member };
  if (above) E.E89(lower, above, address(managerNow(ctx.tfs, above.tf)));
  if (own) E.E10(own.tf);
  if (tf.permission === 'project' && lower.permission === 'full') E.E91(tf, lower);
  return { lower, member: null };
}
// accept: who ({host, id}), the manager of lower, gets the line. request: what the manager here asked with; doing: its own line; wholeTf:
// its branch covers the whole TF, though it has an end. Everything is checked before anything is changed. Returns the line.
export function adopt(ctx, tf, lower, { host, id, place, request, doing, wholeTf = false }) {
  if (place.error) throw new Error(`그 대화의 작업 세션 기록을 읽지 못했습니다: ${place.error}`);
  if (place.at === 'main') E.E92();
  const track = { session: place.session, branch: place.at },
    header = sessionFacts(ctx.project, place.session).headers?.get(place.at),
    manager = address(managerNow(ctx.tfs, tf));
  // One that ended too: the first save on a line takes it up again.
  if (contractOf(ctx.project, track)) E.E99(track);
  if (header?.kind !== ONGOING && !wholeTf) E.E93(track, header?.kind === GOAL ? header.label : null);
  const holder = holderOf(ctx.tfs, track, ctx.project, { host, id });
  if (holder?.tf === tf && holder.member && vacant(holder.member)) E.E96(tf, holder.member, manager);
  if (holder) E.E49(track, holder, holder.tf === tf && Boolean(holder.member), ` ${MOVE_AND_AGAIN}`);
  const role = request.role || track.branch;
  if (!nameable(role) || taken(tf, role)) E.E98(tf, role, manager);
  const member = addMember(ctx, tf, { role, host, id, ...track, how: 'bound' });
  member.adopted = { tf: lower.name, at: nowIso(), expects: request.expects, doing };
  lower.under = { tf: tf.name, ...track };
  ctx.save(lower);
  setRequest(ctx, tf, lower.name);
  // Given out by the one who asked. The reason is no `how`: 맡김 with one is a track opened again.
  ctx.why(member.track_id, {
    given: { reason: `관리 TF '${lower.title}'(${lower.name})을 영입함` },
    by: { who: 'manager', address: request.by },
  });
  return member;
}
export function addMember(ctx, tf, { role, host, id, session, branch, how }) {
  const at = nowIso();
  const member = {
    track_id: randomUUID(),
    role,
    host,
    id,
    previous: [],
    session,
    ...(branch ? { branch } : {}),
    how,
    status: '진행',
    next: '',
    added_at: at,
    updated_at: at,
  };
  tf.members = [...(tf.members || []), member];
  ctx.save(tf);
  return member;
}
// ②-4 remove: the line goes, one line of it stays in recent. left: 'closed' | 'kept' (0.10.4), what became of its
// conversation; none when it had none. One kept goes on by itself: no other line of the TF takes its messages.
const LEFT_TEXT = { closed: '대화 닫음', kept: '대화 남김' };
// A line taken off, as its history says it (ctx.why): how, and what became of its conversation.
const wayOut = (how, left, reason, { into, closed = how } = {}) => ({
  out: { how, left, reason, into },
  ...(left === 'closed' ? { closed: { how: closed } } : {}),
});
const UNDONE = { by: { who: 'tool' }, out: { how: '되돌림' } };
export function removeMember(ctx, tf, member, reason, left, { how = LEFT_TEXT.kept, into } = {}) {
  // Kept, it goes on managing the TF below: that one is its own first.
  const lower = left === 'kept' && below(ctx.tfs, member);
  if (lower) {
    delete lower.under;
    ctx.save(lower);
  }
  const over = member.leaving && member.closing?.kind === 'end',
    said = [reason, lower && `관리 TF '${lower.title}'(${lower.name})은 독립 TF로 돌아감`].filter(Boolean).join(' · ') || undefined;
  ctx.why(member.track_id, over ? { out: { left } } : wayOut(how, left, said, { into, closed: how === 'TF 닫음' ? how : '내보냄' }));
  tf.members = tf.members.filter((m) => m !== member);
  if (left === 'kept' && member.id)
    for (const m of tf.members) {
      const others = (m.previous || []).filter((entry) => {
        const was = parsePreviousRef(entry, m.host);
        return !(was?.host === member.host && was.id === member.id);
      });
      if (others.length < (m.previous || []).length) m.previous = others;
    }
  // A closed track has its line in recent already.
  if (member.closing?.kind !== 'end') {
    const what = [member.branch ? `${member.role} (${trackOf(member)})` : member.role, LEFT_TEXT[left], reason];
    pushRecent(ctx, tf, '풀림', what.filter(Boolean).join(' · '));
  }
  ctx.save(tf);
}
// A track's work branch now: {closed: '끝남' | '그만둠' | '' (open), open: how many to-dos are on it, overdue} or {error}.
export function trackNow(project, m) {
  const { error, status, todo } = trackFacts(project, m);
  return error ? { error } : { closed: branchOpen(status) ? '' : status === ABANDONED ? '그만둠' : '끝남', open: todo.open, overdue: todo.overdue };
}
// What is said of the work branches of lines that went: the ones left open, each with its next.
export function leftOpen(project, members) {
  return members
    .filter((m) => m.branch)
    .map((m) => {
      const facts = trackFacts(project, m);
      if (facts.error) return `브랜치 '${trackOf(m)}'의 상태를 읽지 못했습니다: ${facts.error}`;
      if (!branchOpen(facts.status)) return '';
      return `브랜치 '${trackOf(m)}'는 열린 채 남았습니다.${facts.next ? ` 다음: ${facts.next}` : ''}`;
    })
    .filter(Boolean);
}
// 0.10.5 spawn --model / --effort: a name as the app takes it, passed on as given (the core keeps no list of
// models: they differ by app and change). undefined when not given; a value of another shape is E43.
const CHOICE = /^[A-Za-z0-9._:/\[\]-]{1,80}$/;
export function choiceOf(value, flag) {
  if (value === undefined) return undefined;
  const v = String(value).trim();
  if (!CHOICE.test(v)) E.E43(flag);
  return v;
}
// What a member line says of the model it was started on: '모델 haiku', '모델 haiku · 추론 low', '추론 low'; '' for none.
export const modelLine = (m) =>
  [m?.model ? `모델 ${m.model}` : '', m?.effort ? `추론 ${m.effort}` : ''].filter(Boolean).join(' · ');
// The name of a new track's line: the one given, else its work branch's; one that cannot be a name (E6, E48).
export function trackRole(tf, { role, branch }) {
  if (role !== undefined) {
    const name = checkRole(role);
    if (taken(tf, name)) E.E6();
    return name;
  }
  if (!nameable(branch) || taken(tf, branch)) E.E48(branch);
  return branch;
}
// ②-5 spawn: an empty place for a conversation still being started (slot).
// model, effort (0.10.5): what the manager chose, kept on the line when given.
export function reserve(ctx, tf, { role, host, id, slot, session, branch, model, effort, how = 'spawned' }) {
  if (branch) {
    const holder = holderOf(ctx.tfs, { session, branch }, ctx.project);
    if (holder) E.E49({ session, branch }, holder, holder.tf === tf && Boolean(holder.member));
  }
  role = trackRole(tf, { role, branch });
  const at = nowIso();
  const member = {
    track_id: randomUUID(),
    role,
    host,
    id,
    previous: [],
    slot,
    slot_at: at,
    session,
    ...(branch ? { branch } : {}),
    how,
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    status: '진행',
    next: '',
    added_at: at,
    updated_at: at,
  };
  tf.members = [...(tf.members || []), member];
  ctx.save(tf);
  return member;
}
// A new conversation for a track there already: its line takes the slot of the one being started. A start still under
// way is left alone (E18): its slot is younger than a starter may take, or its first turn runs. undo(ctx, tf) puts the
// line back as it was, with no conversation.
const STARTING = 180000;
export const starting = (project, m) => Boolean(m.slot) && (Date.now() - Date.parse(m.slot_at) < STARTING || running(project, m));
export function reseat(ctx, tf, given, { host, id, slot, model, effort }) {
  const role = roleName(tf, given),
    member = taken(tf, role);
  if (!member) E.E11(role);
  if (!member.branch) E.E53(role);
  if (member.id && !member.slot) E.E50(member, factOf(ctx.project, member, keptStates(ctx.project, tf.name)));
  if (starting(ctx.project, member)) E.E18(role);
  const { slot: _slot, slot_at: _slotAt, ...was } = structuredClone(member);
  sit(member, { host, id });
  const at = nowIso();
  for (const key of ['model', 'effort']) delete member[key];
  Object.assign(member, { slot, slot_at: at, ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
  ctx.save(tf);
  const undo = (ctx, tf) => {
    const i = tf.members.findIndex((m) => m.slot === slot);
    if (i < 0) return;
    tf.members[i] = { ...was, id: null };
    ctx.save(tf);
  };
  return { member, undo };
}
export const stateOn = (project, tf, m) => stateName(factOf(project, m, keptStates(project, tf.name))?.state);
// recall: a conversation of before takes a place again, still being turned on (slot): the line of track_id, which has none, has
// this one or had it when a recall was cut off; without one, a new line for the branch, its name the one before when that is
// free. What the line says of itself stays until it is on (broughtBack). undo(ctx, tf): the line as it was, a new one gone.
export function bringBack(ctx, tf, { host, id, slot, track_id, session, branch, role }) {
  const who = { host, id };
  if (!track_id) {
    const name = nameable(role) && !taken(tf, role) ? role : undefined,
      member = reserve(ctx, tf, { role: name, ...who, slot, session, branch, how: RECALLED });
    member.back = slot;
    ctx.save(tf);
    return { member, undo: (ctx, tf) => unreserve(ctx, tf, slot) };
  }
  const m = seated(tf).find((x) => x.track_id === track_id);
  if (!m) E.E85('그사이 줄이 바뀌었습니다. 다시 하세요.');
  if (closingKey(m)) E.E85(CLOSING_NOW);
  if (starting(ctx.project, m)) E.E18(m.role);
  if (m.id && !m.slot && !is(m, who)) E.E86(m, stateOn(ctx.project, tf, m));
  const { slot: dead, slot_at: _at, back: _back, ...was } = structuredClone(m),
    cut = Boolean(dead) && m.how === RECALLED;
  // One it had when a start was cut off never got there, but for the one that was on it.
  if (dead && tf.logged?.[track_id]?.conv !== address(m)) was.id = null;
  m.previous = previousFor(m, host).filter((entry) => !is(parsePreviousRef(entry, host), who));
  if (m.host !== host) {
    delete m.model;
    delete m.effort;
  }
  Object.assign(m, { ...who, slot, slot_at: nowIso(), back: slot });
  ctx.save(tf);
  const undo = (ctx, tf) => {
    if (cut) return unreserve(ctx, tf, slot);
    const i = tf.members.findIndex((x) => x.slot === slot);
    if (i < 0) return;
    tf.members[i] = was;
    ctx.save(tf);
  };
  return { member: m, undo };
}
// What the conversation on a line is still to be told of having been brought back, or null.
export const untoldOf = (m) => (m?.id && m.untold?.of === address(m) ? m.untold : null);
export function toldOf(ctx, tf, { host, id }) {
  const m = seated(tf).find((x) => is(x, { host, id }));
  if (!m?.untold) return;
  delete m.untold;
  ctx.save(tf);
}
// A start or a recall that stopped is over: the line has no conversation, its own (closed by now) going with it.
export function dropStopped(ctx, tf, was, how) {
  const m = seated(tf).find((x) => x.slot && x.slot === was.slot);
  if (!m) return null;
  const known = tf.logged?.[m.track_id]?.conv === address(m);
  if (known) ctx.why(m.track_id, { closed: { how } });
  const recalled = recalling(m);
  delete m.slot;
  delete m.slot_at;
  delete m.back;
  if (known || recalled) vacate(m);
  else m.id = null;
  ctx.save(tf);
  return m;
}
// Whether the one being started on a line is a conversation brought back; comingBack: the TF that brings this one back now, or null.
export const recalling = (m) => Boolean(m.slot) && m.back === m.slot;
export const comingBack = (project, who) =>
  quietly(() => allTfs(project).find((tf) => isOpen(tf) && seated(tf).some((m) => is(m, who) && recalling(m)))) || null;
// All that it is told of its track when it starts: its place and its contract may not be there yet, and what it is to know comes
// with its first message.
export const comingBackText = (tf) =>
  `이 대화는 관리 TF '${tf.title}'이 다시 부르는 중이다. 곧 오는 관리자의 첫 메시지가 지금 상황이고, 그 전에 기억하는 것과 다르면 그 메시지가 맞다.`;
export const RECALLED = 'recalled',
  CLOSING_NOW = '닫는 중입니다. 다 닫힌 뒤 다시 하세요.';
// It is on: its place is its own, and the line a working one. why: what it was brought back for. Returns the line, or null when
// it is gone.
export function broughtBack(ctx, tf, { slot, host, id, why, told }) {
  const stayed = tf.logged?.[current(tf).find((m) => m.slot === slot)?.track_id]?.conv === `${host}:${id}`,
    m = fill(ctx, tf, { slot, host, id });
  if (!m) return null;
  for (const key of ['waiting', 'rest', 'gone', 'failed', ...(stayed ? [] : ['legacy'])]) delete m[key];
  Object.assign(m, { status: '진행', status_at: m.updated_at, untold: { of: `${host}:${id}`, why, ...told } });
  ctx.why(m.track_id, { recalled: { reason: why } });
  return m;
}
// 0.10.5: the model and effort the starter says the conversation actually got (an alias may come back as the model
// it names); a value it does not say is left out. The line is found by its slot, or (its start hook already filled
// it) by the conversation's id. Same as before: nothing.
export function started(ctx, tf, { slot, host, id }, { model, effort } = {}) {
  const member =
    current(tf).find((m) => m.slot === slot) || (id ? current(tf).find((m) => m.host === host && m.id === id) : null);
  if (!member) return null;
  const want = { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
  if ((member.model || undefined) === want.model && (member.effort || undefined) === want.effort) return member;
  delete member.model;
  delete member.effort;
  Object.assign(member, want);
  member.updated_at = nowIso();
  ctx.save(tf);
  return member;
}
// Undo of reserve when the starter could not be run.
export function unreserve(ctx, tf, slot) {
  for (const m of (tf.members || []).filter((m) => m.slot === slot)) ctx.why(m.track_id, UNDONE);
  tf.members = (tf.members || []).filter((m) => m.slot !== slot);
  ctx.save(tf);
}
// A start that failed: the line stays 막힘 with why. Its slot is let go; a conversation that took the place all the
// same (only its first instruction failed) stays on it. Returns whether the line was still this start's.
export function spawnFailed(ctx, tf, { slot, role, why }) {
  const member =
    current(tf).find((m) => m.slot === slot) || current(tf).find((m) => m.role === role && m.id && !m.slot);
  if (!member) return false;
  if (member.slot) {
    member.id = null;
    delete member.slot;
    delete member.slot_at;
  }
  const at = nowIso();
  Object.assign(member, { status: '막힘', status_at: at, failed: { at, why }, updated_at: at });
  ctx.save(tf);
  return true;
}
// The started conversation takes its place: its id, and the slot is gone. Same id again: nothing.
export function fill(ctx, tf, { slot, host, id }) {
  const member = current(tf).find((m) => m.slot === slot && m.host === host);
  if (!member) return null;
  member.id = id;
  delete member.slot;
  delete member.slot_at;
  delete member.back;
  member.updated_at = nowIso();
  ctx.save(tf);
  return member;
}
// A place's previous as a holder of the app `host` keeps it. When the app changed, the bare ids already there were of
// the old app and get its name, so every entry still names one conversation.
const previousFor = (holder, host) =>
  (holder.previous || []).map((entry) => {
    const ref = holder.host === host ? null : parsePreviousRef(entry, holder.host);
    return ref ? `${ref.host}:${ref.id}` : entry;
  });
// A conversation (its id null while it is being started) takes a track that has none: 진행 again, and a track like any
// other from now on. Another app's: the model and effort of the one before go (that app's names).
function sit(member, { host, id }) {
  const at = nowIso();
  if (member.host !== host) {
    member.previous = previousFor(member, host);
    delete member.model;
    delete member.effort;
  }
  for (const key of ['waiting', 'rest', 'failed', 'untold', 'legacy']) delete member[key];
  Object.assign(member, { host, id, status: '진행', status_at: at, updated_at: at });
}
// The line of a track whose conversation is gone: it stays, with none.
function vacate(member) {
  member.previous = [...new Set([...(member.previous || []), member.id])].filter(Boolean);
  delete member.closing;
  delete member.rest;
  delete member.untold;
  Object.assign(member, { id: null, updated_at: nowIso() });
}
// A track's conversation goes elsewhere: the line stays, waiting, with none.
function leave(member) {
  vacate(member);
  Object.assign(member, { status: '기다림', status_at: nowIso() });
}
// A place's holder replaced by {host, id}: the old address goes to previous (once).
function moveHolder(holder, { host, id }) {
  holder.previous = [...new Set([...previousFor(holder, host), formatPreviousRef(holder.host, holder.id, host)])];
  holder.host = host;
  holder.id = id;
}
// A conversation that replaced another (/clear, a continuation, a handoff from another app) takes over its place in
// an open TF. previous: refs as core/storage.mjs parsePreviousRef reads them. A member that changed app loses the
// model and effort it was started with (the other app's names). The manager of a TF below a track follows that line
// (align); with the line gone, the TF is the new conversation's own. Returns whether anything changed.
export function follow(ctx, tf, { host, id, previous }) {
  let changed = false;
  for (const entry of previous || []) {
    const old = parsePreviousRef(entry, host);
    if (!old || (old.host === host && old.id === id)) continue;
    const holds = (who) => who?.host === old.host && who?.id === old.id;
    const alone = !lineAbove(ctx.tfs, tf),
      left = letLoose(ctx.tfs, tf, old) && !seatsOf(ctx.tfs, host, id).manages;
    if (holds(tf.manager) && (alone || left)) {
      moveHolder(tf.manager, { host, id });
      if (left) delete tf.under;
      changed = true;
    }
    for (const m of seated(tf))
      if (holds(m)) {
        const rests = isResting(m);
        moveHolder(m, { host, id });
        if (rests) m.rest.of = address(m);
        if (old.host !== host) {
          delete m.model;
          delete m.effort;
        }
        m.updated_at = nowIso();
        changed = true;
      }
  }
  if (changed) ctx.save(tf);
  return changed;
}

// ── A track's end and rest ──
// How a line's work branch was closed (core/tf-track.mjs endingOf), with what is left on it said; null while it is
// open or cannot be read. told: what the one closing it says itself ({session, branch, ...}).
function endOfTrack(project, m, told) {
  const facts = sessionFacts(project, m.session),
    end = facts.error ? null : endingOf(facts, m);
  if (!end) return null;
  if (told && told.session === m.session && told.branch === m.branch) Object.assign(end, told.end);
  const left = facts.todos.filter((t) => t.branch === m.branch).length;
  return left ? { ...end, text: `${end.text} (남은 작업 todo ${left}건은 백로그로)`.trim() } : end;
}
const branchOf = (project, m) => {
  const facts = sessionFacts(project, m.session);
  return facts.error ? undefined : facts.headers.get(m.branch);
};
// Whether a line being closed is to be a member again: its branch is open and no other line took it.
const reopened = (project, tfs, m) => {
  const header = branchOf(project, m);
  return (
    Boolean(header) &&
    branchOpen(header.status) &&
    !tfs.filter(isOpen).some((tf) => current(tf).some((x) => x !== m && sameTrack(x, m)))
  );
};
const recentOf = (tf, m) =>
  (tf.recent || []).find((r) => r.track === trackOf(m) && r.at === m.closing?.recent) || null;
const manages = (tfs, m) => Boolean(m.id) && Boolean(seatsOf(tfs, m.host, m.id).manages);
// What a line needs to agree with its work branch: 'end' (closed: off the roster), 'again' (closed again: when and by
// whom anew), 'back' (opened again), or null.
function needOf(project, tfs, tf, m, told) {
  if (!m.branch) return null;
  const end = endOfTrack(project, m, told);
  if (m.closing?.kind === 'end') {
    if (!end) return reopened(project, tfs, m) ? { act: 'back' } : null;
    const said = recentOf(tf, m);
    const same = m.closing.since === end.since && (m.closing.by || '') === end.by;
    return same && (!said || (said.text === end.text && (said.record || '') === end.record)) ? null : { act: 'again', end };
  }
  return end && (!m.legacy || m.leaving) && !m.slot ? { act: 'end', end } : null;
}
const endLine = ({ text, record }) => ({ text, ...(record ? { record } : {}) });
// The branch is closed: one line in recent; the line goes when no conversation is to be closed for it, else it stays
// until that is done. Words of the person not told yet go with the line in recent.
function endTrack(ctx, tf, m, end) {
  const { text, ...more } = endLine(end),
    must = m.must && !m.must.told_at ? { must: m.must.text } : {},
    stays = manages(ctx.tfs, m);
  pushRecent(ctx, tf, '끝남', text, { track: trackOf(m), ...more, ...must });
  const manager = address(managerNow(ctx.tfs, tf));
  // One the manager takes out is told as that, not as its own end.
  if (m.leaving) ctx.why(m.track_id, { out: { left: stays ? 'kept' : null } });
  else ctx.why(m.track_id, { end: { by: end.by ? { who: end.by === manager ? 'manager' : 'member', address: end.by } : ctx.by, reason: text } });
  if (!m.id || stays) tf.members = tf.members.filter((x) => x !== m);
  else
    m.closing = {
      key: m.leaving?.key || m.closing?.key || randomUUID(),
      kind: 'end',
      since: end.since,
      by: end.by,
      recent: tf.recent[0].at,
    };
}
function takeBack(tf, m) {
  tf.recent = (tf.recent || []).filter((r) => r !== recentOf(tf, m));
  const name = m.role;
  for (let n = 2; taken(tf, m.role); n++) m.role = `${name}-${n}`;
  delete m.closing;
  delete m.leaving;
  m.updated_at = nowIso();
}
// The rosters brought in line with the work branches: a track whose branch was closed leaves (whoever closed it), one
// opened again comes back, a line without a branch gets its own. Nothing is locked when nothing is to be done. session:
// only its tracks; tf: only that TF; ended: a branch dropped just now, {session, branch, end: {since, by, text}}.
// Returns the conversations whose track ended here and that are to be closed: [{host, id, title}].
export function syncTracks(project, { session, tf: only, ended } = {}) {
  const wanted = (tf) => isOpen(tf) && (!only || tf.name === only);
  const needs = (tfs, tf) =>
    seated(tf)
      .filter((m) => !session || m.session === session)
      .map((m) => [m, needOf(project, tfs, tf, m, ended)])
      .filter(([, need]) => need);
  const behind = (tfs, tf) => needs(tfs, tf).length > 0 || homesOf(project, tfs, tf).size > 0;
  const now = allTfs(project);
  if (!now.filter(wanted).some((tf) => behind(now, tf))) return [];
  return withTf(project, (ctx) =>
    ctx.tfs
      .filter(wanted)
      .filter((tf) => behind(ctx.tfs, tf))
      .flatMap((tf) => {
        const closing = [];
        for (const [m, { act, end }] of needs(ctx.tfs, tf)) {
          if (act === 'back') takeBack(tf, m);
          else if (act === 'end') {
            endTrack(ctx, tf, m, end);
            if (m.closing) closing.push({ host: m.host, id: m.id, title: tf.title });
          } else {
            const said = recentOf(tf, m);
            if (said) Object.assign(said, endLine(end));
            Object.assign(m.closing, { since: end.since, by: end.by });
          }
        }
        ctx.save(tf);
        return closing;
      }),
  );
}
// Something done on the side: a failure is one line on stderr and the caller goes on.
export function quietly(fn) {
  try {
    return fn();
  } catch (error) {
    console.error(`head-context: ${error.message}`);
    return undefined;
  }
}
// When a conversation last saved its work on a line's track (epoch ms), null when never. On the track, a branch under
// it or the main of its session, only what it left on the track or under it counts: a note on main does not hide work
// on the track not saved.
function savedAt(facts, m, place, closing) {
  const me = `${m.host}:${m.id}`;
  let own = ownRecords(facts, me);
  if (m.branch && (onTrack(facts.headers, place, m) || (place?.session === m.session && place.at === 'main')))
    own = own.filter((e) => onTrack(facts.headers, { session: m.session, branch: e.stem }, m));
  const times = own.map((e) => Date.parse(e.timestamp));
  if (closing?.by === me) times.push(Date.parse(closing.since));
  return times.length ? Math.max(...times) : null;
}
// What it did after that and did not save: {at, worked: true | false | null (not known)}.
export function unsaved(project, m, closing = null) {
  const facts = sessionFacts(project, m.session);
  const at = facts.error ? null : savedAt(facts, m, placeOf(project, m.host, m.id), closing);
  return { at, worked: at === null ? null : workedAfter(project, { host: m.host, id: m.id, since: at }) };
}
// Whether the rest of a line is over: a turn of its conversation ended since, and it saved or did something in it (or
// that cannot be told). An answer alone leaves it resting.
export function restOver(project, m) {
  if (!isResting(m) || closingKey(m)) return false;
  const since = Date.parse(m.rest.at),
    facts = sessionFacts(project, m.session);
  if (!(Date.parse(lastTurn(project, m.host, m.id)?.ended) > since)) return false;
  const saved = !facts.error && ownRecords(facts, address(m)).some((e) => Date.parse(e.timestamp) > since);
  return saved || workedAfter(project, { host: m.host, id: m.id, since }) !== false;
}
// Its line is a working one again. updated_at stays: what the conversation reported of that turn is later than its line.
function endRest(m) {
  delete m.rest;
  delete m.waiting;
  Object.assign(m, { status: '진행', status_at: nowIso() });
}
// The one place that decides whether the conversation of a line being closed may be closed now (its turn is over). Reads
// only. {act}: 'close'; 'finish', nothing to close; 'release', the conversation works elsewhere: only the line goes;
// 'back', the branch is open again; 'cancel', it does not rest after all; 'hold', not now: {why, kind, ...}.
export function closeDecision(project, row) {
  const tfs = allTfs(project),
    hold = (kind, why, more) => ({ act: 'hold', kind, why, ...more });
  // One that manages goes on, but for a rest of a track whose TF below has none to look after: that TF waits with it.
  const lower = below(tfs, row),
    own = seatsOf(tfs, row.host, row.id).manages,
    ending = row.closing.kind === 'end' || Boolean(endOfTrack(project, row));
  if (!row.id || (own && (own !== lower || ending))) return { act: 'finish' };
  if (lower && busy(lower).length) return { act: 'cancel' };
  const facts = sessionFacts(project, row.session),
    { leaving } = row,
    header = facts.headers?.get(row.branch),
    place = placeOf(project, row.host, row.id);
  // Where a conversation is taken out from does not matter: only what it did since.
  if (!header || (!leaving && (!place || place.error))) return hold('unread', '작업 세션 기록을 읽지 못함');
  const same = (m) => m.closing?.key === row.closing.key,
    others = tfs.map((tf) => ({ ...tf, members: (tf.members || []).filter((m) => !same(m)) }));
  const end = endOfTrack(project, row),
    closing = end ? { ...row.closing, kind: 'end', since: end.since, by: end.by } : row.closing;
  if (closing.kind === 'end' && !end && reopened(project, others, row)) return { act: 'back' };
  const me = `${row.host}:${row.id}`,
    since = Date.parse(leaving?.at || closing.since),
    savedSince = ownRecords(facts, me).some((e) => Date.parse(e.timestamp) > since);
  if (closing.kind === 'end') {
    const here =
      leaving ||
      (place.session === row.session &&
      (closing.by === me
        ? place.at === openAt(header.parent, (stem) => facts.headers.get(stem))
        : place.branch === row.branch));
    if (savedSince || !here) return { act: 'release' };
  } else if (savedSince || (Date.parse(place.bound_at) > since && !onTrack(facts.headers, place, row)))
    return { act: 'cancel' };
  if (leaving?.discard) return { act: 'close' };
  const { at, worked } = unsaved(project, row, closing);
  if (worked === null) return hold('unknown', '마지막 저장 뒤에 한 일이 있는지 알 수 없음');
  if (worked)
    return hold(
      'work',
      `마지막 저장(${isoOf(at)}) 뒤에 한 일이 저장되지 않음 — 이어 갈 일이면 그 브랜치에 저장하게 하${closing.kind === 'end' ? `고, 버릴 일이면 remove --close ${trackOf(row)} --discard` : `세요.${discardText(row.role)}`}`,
      { at: isoOf(at) },
    );
  const names = backgroundOf(project, row);
  if (names === null) {
    const cause = backgroundUnknown(project, row);
    return hold('background-unknown', `백그라운드 일이 도는지 알 수 없음(${cause})`, { cause });
  }
  if (names.length) return hold('background', `백그라운드 일이 돌고 있음: ${names.join(', ')}`, { names });
  return { act: 'close' };
}
// Who has the conversation of a line closed: the manager, who takes its track out or makes way for another on it, also
// when that is gone on with later; else who does it now (by).
export const closerOf = ({ leaving, closing }, by) =>
  leaving ? { who: 'manager', address: leaving.by } : closing?.close && by.who !== 'manager' ? { who: 'manager' } : by;
// What closeDecision said of a line (row), done to it; a conversation it said to close is closed by now, one put to sleep
// (act: 'rest') sleeps. Returns false when it is to be decided again: the track of one put to sleep ended meanwhile.
export function settleClose(ctx, tf, row, { act, why, unsure }) {
  const key = closingKey(row),
    m = seated(tf).find((x) => closingKey(x) === key),
    // Taken out by the manager, unless its own end is in the history already.
    how = ({ closing, leaving, track_id }) =>
      closing?.kind === 'wait' ? (closing.close ? '갈아 끼움' : '기다림') : leaving && !tf.logged?.[track_id]?.ended ? '내보냄' : '마감',
    closed = (line) => act === 'close' && ctx.why(line.track_id, { closed: { how: how(row), by: closerOf(row, ctx.by) }, out: { left: 'closed' } });
  if (!m) {
    // Its branch was opened again while its conversation was being closed.
    const back = act === 'close' && current(tf).find((x) => x.host === row.host && x.id === row.id);
    if (back) {
      closed(back);
      leave(back);
      ctx.save(tf);
    }
    return true;
  }
  if (act === 'rest') {
    if (m.closing?.kind !== 'wait' || m.closing.close || endOfTrack(ctx.project, m)) return false;
    delete m.closing;
    m.rest = { at: nowIso(), of: address(m) };
    ctx.save(tf);
    return true;
  }
  closed(m);
  if (act === 'finish' || act === 'release') ctx.why(m.track_id, { out: { left: m.id ? 'kept' : null } });
  if (act === 'hold') Object.assign(m.leaving && m.closing?.kind !== 'end' ? m.leaving : m.closing, { why, unsure: unsure || undefined, tried_at: nowIso() });
  else if (act === 'back') takeBack(tf, m);
  else if (act === 'cancel') {
    delete m.closing;
    delete m.waiting;
    Object.assign(m, { status: '진행', status_at: nowIso(), updated_at: nowIso() });
  } else if (act === 'release' || m.closing.kind === 'end') tf.members = tf.members.filter((x) => x !== m);
  else vacate(m);
  ctx.save(tf);
  return true;
}
// The key of a line whose conversation is being closed, or that is being taken out; undefined for any other.
export const closingKey = ({ closing, leaving }) => closing?.key ?? leaving?.key;
// A track the manager takes out: what is to be done is on its line first, so that whatever is cut off is gone on with
// (core/app-turn.mjs tryClose). Said again of one that could not be closed: anew, from now. Returns its key, null when
// the line is gone or its conversation another.
export function takeOut(ctx, tf, was, { at = nowIso(), end, reason, into, by, discard }) {
  const m = seated(tf).find((x) => x.track_id === was.track_id && x.host === was.host && x.id === was.id);
  if (!m) return null;
  const key = closingKey(m) || randomUUID();
  m.leaving = { key, at, end, ...(reason ? { reason } : {}), ...(into ? { into } : {}), by, ...(discard ? { discard } : {}) };
  ctx.save(tf);
  return key;
}
// The same taken back, when its branch could not be ended or its conversation went on.
export function keepOn(ctx, tf, key) {
  const m = seated(tf).find((x) => x.leaving?.key === key && x.closing?.kind !== 'end');
  if (!m) return;
  delete m.leaving;
  ctx.save(tf);
}
// The lines still being closed: a manager's whole TF, or (own) a member's own line. [{tf, key}]
export function pendingClosers(project, { host, id }, { own = false } = {}) {
  const tfs = allTfs(project),
    me = { host, id };
  return tfs
    .filter(isOpen)
    .flatMap((tf) =>
      seated(tf)
        .filter((m) => closingKey(m) && is(own ? m : managerOf(tfs, tf), me))
        .map((m) => ({ tf: tf.name, key: closingKey(m) })),
    );
}
// Their runners started (core/app-turn.mjs startClosers, loaded only when there is one): at a member's turn end its
// own, at a manager's turn the ones left of its TF. A failure is told on stderr.
export async function retryClosers(project, who, options) {
  try {
    const lines = pendingClosers(project, who, options);
    if (lines.length) (await import('./app-turn.mjs')).startClosers(project, lines);
  } catch (error) {
    console.error(`head-context: ${error.message}`);
  }
}
// A line whose conversation is to rest: 기다림, and put to sleep (or closed, where there is no sleep) once its turn is over.
// Said again, it rests from now. close: it is closed, to make way for another conversation: it waits since when it did, and one
// that did not wait begins no waiting (none).
export function resting(m, what, { close = false } = {}) {
  const { legacy: _legacy, rest: _rest, ...line } = m,
    at = nowIso();
  return {
    ...line,
    ...(m.status === '기다림' ? {} : { status: '기다림', status_at: at }),
    waiting: { ...(close && (m.waiting || { none: true })), for: what ?? m.waiting?.for ?? '', at: (close && m.waiting?.at) || at },
    closing: { key: closingKey(m) || randomUUID(), kind: 'wait', since: at, ...(close ? { close } : {}) },
    updated_at: at,
  };
}
// The line `was` put to rest, if the same conversation is still on it: its closing.key, else null.
export function waitTrack(ctx, tf, was, what, options) {
  const i = tf.members.findIndex((m) => m.host === was.host && m.id === was.id && m.branch && sameTrack(m, was));
  if (i < 0 || tf.members[i].closing?.kind === 'end') return null;
  tf.members[i] = resting(tf.members[i], what, options);
  ctx.save(tf);
  return tf.members[i].closing.key;
}
// The conversation `was`, closed by now, is off its line: 기다림 with none, whatever it left undone. Returns whether it
// was still there.
export function discardTrack(ctx, tf, was, what) {
  const i = tf.members.findIndex((m) => m.host === was.host && m.id === was.id && m.role === was.role);
  if (i < 0) return false;
  tf.members[i] = resting(tf.members[i], what, { close: true });
  delete tf.members[i].failed;
  ctx.why(tf.members[i].track_id, { closed: { how: '갈아 끼움' } });
  vacate(tf.members[i]);
  ctx.save(tf);
  return true;
}
// Conversations currently holding an active seat (manager or current member) in any open TF, as "<host>:<id>" keys.
export function activeTfSeats(project) {
  const seats = new Set();
  let tfs;
  try {
    tfs = allTfs(project);
  } catch {
    return seats;
  }
  for (const tf of tfs.filter(isOpen))
    for (const holder of [managerOf(tfs, tf), ...seated(tf)])
      if (holder?.host && holder?.id) seats.add(`${holder.host}:${holder.id}`);
  return seats;
}
// Where a message to `target` (<host>:<id>) goes now: when that conversation's place in an open TF (manager or current
// member) was taken over by another, the new holder's address; when it left a track that has none now, or a TF that waits
// with such a track, the one who manages above (receiver), with `lead` to put before the message (E60 when that one itself
// sends it). note: what the sender is told. {redirected: false, to: target} for anything else, and when the TF records
// cannot be read. The members and managers still running know the old address only. from: the sender's address.
export function resolveMovedAddress(project, target, { from } = {}) {
  const stay = { redirected: false, to: target };
  const ref = parsePreviousRef(target);
  if (!ref || !['claude', 'codex', 'antigravity'].includes(ref.host)) return stay;
  let open;
  try {
    open = allTfs(project).filter(isOpen);
  } catch {
    return stay;
  }
  const isTarget = (who) => who?.host === ref.host && who?.id === ref.id;
  // A conversation that holds a live seat in any open TF (e.g. rejoined/promoted after handing off) is reached directly.
  const { manages, member } = seatsOf(open, ref.host, ref.id);
  if (manages || member) return stay;
  const wasHere = (holder) => (holder.previous || []).some((entry) => isTarget(parsePreviousRef(entry, holder.host)));
  for (const tf of open) {
    const manager = managerOf(open, tf);
    for (const [holder, now] of [[tf.manager, manager], ...seated(tf).map((m) => [m, m])]) {
      if (!now?.id || isTarget(now) || !wasHere(holder)) continue;
      const to = address(now);
      return {
        redirected: true,
        to,
        role: holder === tf.manager ? MANAGER : holder.role,
        tf: tf.name,
        note: `참고: 대상 대화가 ${to}로 이동하여 새 주소로 전달했습니다.`,
      };
    }
  }
  for (const tf of open) {
    const waits = !managerOf(open, tf) && (isTarget(tf.manager) || wasHere(tf.manager)),
      m = waits ? null : seated(tf).find((m) => !m.id && wasHere(m));
    if (!waits && !m) continue;
    const got = receiver(open, tf, m ? { track: m, member: m } : {}),
      to = address(got.manager),
      role = got.member?.role,
      track = got.track.branch ? trackOf(got.track) : role;
    if (!to) continue;
    if (from === to) E.E60(role, got.track);
    return {
      redirected: true,
      to,
      role: MANAGER,
      tf: got.tf.name,
      track,
      lead: `[관리 TF '${got.tf.title}'의 트랙 '${track}'로 온 말] 이 트랙에는 지금 대화가 없어 관리자에게 전합니다. 보낸 곳: ${from}. 이어 가려면 ${spawnOn(role, got.track)}의 첫 지시에 이 말을 넣으세요.`,
      note: `참고: 트랙 '${track}'에 지금 대화가 없어 관리자(${to})에게 전했습니다.`,
    };
  }
  return stay;
}
// The message as it goes to where resolveMovedAddress sends it.
export const movedText = ({ lead }, text) => (lead ? `${lead}\n\n${text}` : text);
// The sending of it: a refusal says of which conversation it is when that is the one that took over.
export async function movedSend({ redirected, lead, to }, send) {
  try {
    return await send();
  } catch (error) {
    if (redirected && !lead) error.message = error.message.replace(/^이 대화(는|가) /, `이 대화는 새 대화 ${to}로 넘어갔고, 그 대화$1 `);
    throw error;
  }
}
// A time the person named (--check-at): "YYYY-MM-DD HH:MM[:SS]" is this computer's time; anything else must
// carry its zone (ISO 8601 with Z or ±hh:mm). Kept as ISO (UTC).
export function timeOf(value) {
  const text = String(value ?? '').trim();
  const local = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  const ms = local
    ? new Date(+local[1], +local[2] - 1, +local[3], +local[4], +local[5], +(local[6] || 0)).getTime()
    : /(Z|[+-]\d{2}:?\d{2})$/i.test(text)
      ? Date.parse(text)
      : NaN;
  if (!Number.isFinite(ms)) E.E38();
  return new Date(ms).toISOString();
}
// The thing a mark is on: an ask (--key) or a member line (--role), one of them.
function marked(tf, o) {
  const hasKey = given(o.key),
    hasRole = given(o.role);
  if (hasKey === hasRole) E.E41();
  if (hasKey) {
    if (typeof o.key !== 'string' || !KEY.test(o.key)) E.E22();
    const ask = (tf.asks || []).find((a) => a.key === o.key);
    if (!ask) E.E21(o.key);
    return { item: ask, label: `정할 것 '${o.key}'` };
  }
  const role = roleName(tf, String(o.role));
  const member = taken(tf, role);
  if (!member) E.E11(role);
  return { item: member, label: `구성원 '${role}'` };
}
// The must-check mark (필수 확인): the person's words for when to be told, kept as said; when it was put; a time
// only when the person named one. There is no default condition.
const mustOf = (text, checkAt, flag) => {
  if (!given(text)) E.E39(flag);
  return {
    text: line(String(text), 'must'),
    at: nowIso(),
    ...(given(checkAt) ? { check_at: timeOf(checkAt) } : {}),
  };
};
// Where this checkpoint stands: each member it gathers, and whether its result is back (its line turned 끝남 or
// 기다림 after the checkpoint was set, or it left the TF after that). null when there is none.
const BACK = new Set(['끝남', '기다림']);
export function checkpointState(tf) {
  const c = tf.checkpoint;
  if (!c) return null;
  const set = Date.parse(c.set_at) || 0;
  const roles = (c.roles || []).map((role) => {
    const now = taken(tf, role);
    if (now) return { role, back: BACK.has(now.status) && (Date.parse(now.status_at) || 0) >= set };
    return { role, back: true, left: true };
  });
  return {
    title: c.title || '',
    roles,
    back: roles.filter((r) => r.back).length,
    set_at: c.set_at,
    raised_at: c.raised_at || null,
    ...(c.raised_text ? { raised_text: c.raised_text } : {}),
    ...(c.early ? { early: c.early } : {}),
  };
}
// An answered ask as the person saw it, with the answer: its file, and the file's name as its id.
const answeredFile = (project, tf, id) => path.join(tfDir(project, tf.name), 'answered', `${id}.js`);
function keepAnswered(project, tf, ask, answer) {
  const at = nowIso(),
    id = `${at.replace(/[-:.]/g, '')}-${ask.key}`,
    file = noSymlink(answeredFile(project, tf, id));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  atomicText(file, `tfAnswered(${JSON.stringify({ version: 1, id, key: ask.key, answer, answered_at: at, ask })});\n`);
  return id;
}
// ②-6 board: one line of the board. Returns what it says it did.
export function boardLine(ctx, tf, part, o) {
  const key = () => {
    if (typeof o.key !== 'string' || !KEY.test(o.key)) E.E22();
    return o.key;
  };
  if (part === 'goal') tf.goal = line(String(o.text ?? ''), 'text');
  else if (part === 'ask') {
    const k = key();
    if (!given(o.title) || !given(o.recommend)) E.E28();
    const asks = tf.asks || [];
    const i = asks.findIndex((a) => a.key === k);
    const was = i >= 0 ? asks[i] : null;
    const at = nowIso();
    // The same ask written again keeps when it was first put up (how long it has waited) and its mark.
    const must = o.must !== undefined ? mustOf(o.must, o['check-at'], '--must') : was?.must;
    if (o.must === undefined && given(o['check-at'])) E.E39('--must');
    if (o.option !== undefined && o.item !== undefined) E.E44();
    const { settles, unknown } = saidOf(o);
    const ask = {
      key: k,
      title: short(o.title, 'title', 'text'),
      recommend: short(o.recommend, 'recommend', 'text'),
      ...(o.text !== undefined ? { text: prose(o.text, 'text') } : {}),
      settles,
      ...(o.target !== undefined ? { targets: refsOf(o.target, 'target') } : {}),
      ...(o.option !== undefined ? { options: optionsOf(o.option) } : {}),
      ...(o.item !== undefined ? { items: itemsOf(o.item) } : {}),
      unknown,
      ...(o.ref !== undefined ? { refs: refsOf(o.ref) } : {}),
      ...(o.waiting !== undefined ? { waiting: oneLine(o.waiting, 'waiting') } : {}),
      at,
      since: was ? was.since || was.at : at,
      ...(must ? { must } : {}),
    };
    tf.asks = i >= 0 ? asks.map((a, j) => (j === i ? ask : a)) : [...asks, ask];
  } else if (part === 'answer') {
    const k = key();
    const text = line(String(o.text ?? ''), 'text');
    const ask = (tf.asks || []).find((a) => a.key === k);
    if (!ask) E.E21(k);
    // Kept first: cut off here, the ask is still on the board.
    const id = keepAnswered(ctx.project, tf, ask, text);
    tf.asks = tf.asks.filter((a) => a.key !== k);
    pushRecent(ctx, tf, '결정', `${ask.title || ask.text} → ${text}`, { ask: id });
  } else if (part === 'move') {
    // An ask to place `to` (1 is the top, past the end is the last); its key and words stay.
    const k = key();
    const asks = [...(tf.asks || [])];
    const i = asks.findIndex((a) => a.key === k);
    if (i < 0) E.E21(k);
    const to = o.to === undefined || o.to === '' ? 1 : Number(o.to);
    if (!Number.isInteger(to) || to < 1) E.E29();
    const j = Math.min(to, asks.length) - 1;
    if (i === j) return 'same';
    const [ask] = asks.splice(i, 1);
    asks.splice(j, 0, ask);
    tf.asks = asks;
  } else if (part === 'row') {
    const role = roleName(tf, o.role);
    const member = taken(tf, role);
    if (!member) E.E11(role);
    if (!STATUSES.includes(o.status)) E.E23();
    if (o.status === '끝남' && member.branch && !member.legacy) E.E51();
    const next = o.next === undefined ? member.next : short(o.next, 'next', 'detail');
    const detail = o.detail === undefined ? member.detail : prose(o.detail, 'detail');
    const refs = o.ref === undefined ? member.refs : refsOf(o.ref);
    const ended = o.status === '끝남' && member.status !== '끝남';
    const sameRefs = JSON.stringify(member.refs) === JSON.stringify(refs);
    if (member.status === o.status && member.next === next && member.detail === detail && sameRefs) return 'same';
    if (member.status !== o.status) member.status_at = nowIso();
    member.status = o.status;
    member.next = next;
    if (detail !== undefined) member.detail = detail;
    if (refs !== undefined) member.refs = refs;
    member.updated_at = nowIso();
    if (ended) pushRecent(ctx, tf, '끝남', next ? `${member.role}: ${next}` : member.role);
  } else if (part === 'done') pushRecent(ctx, tf, '끝남', line(String(o.text ?? ''), 'text'));
  else if (part === 'checkpoint') {
    // What this checkpoint gathers: the members whose result must be back before it goes up to the person.
    const roles = [...new Set([o.member].flat().filter((r) => given(r)).map((r) => roleName(tf, String(r))))];
    if (!roles.length) E.E42();
    for (const role of roles) if (!taken(tf, role)) E.E11(role);
    tf.checkpoint = {
      ...(given(o.title) ? { title: short(o.title, 'title', 'text') } : {}),
      roles,
      set_at: nowIso(),
      raised_at: null,
    };
  } else if (part === 'raise') {
    // Raised: everything gathered goes up to the person at once (an environment may tell the person now).
    const early = given(o.early) ? line(String(o.early), 'early') : null;
    if (!tf.checkpoint) {
      if (!early) E.E35();
      tf.checkpoint = { roles: [], set_at: nowIso(), raised_at: null };
    }
    const c = tf.checkpoint;
    if (c.raised_at) E.E36(c.raised_at);
    const state = checkpointState(tf);
    const out = state.roles.filter((r) => !r.back).map((r) => r.role);
    if (out.length && !early) E.E37(out);
    c.raised_at = nowIso();
    if (given(o.text)) c.raised_text = line(String(o.text), 'text');
    if (early) c.early = early;
    pushRecent(
      ctx,
      tf,
      '올림',
      `${c.title || '체크포인트'} 올림 (돌아옴 ${state.back}/${state.roles.length}${early ? `, 먼저: ${early}` : ''})`,
    );
  } else if (part === 'must') {
    // Put on (or, with --off, taken off) only when the person said they must check this themselves, in their words.
    const { item, label } = marked(tf, o);
    if (given(o.off)) {
      if (!item.must) E.E40(label);
      delete item.must;
    } else item.must = mustOf(o.text, o['check-at'], '--text');
  } else if (part === 'due') {
    // The person's condition (one that is not a time) is met, as the manager sees it; an environment may tell the person.
    const { item, label } = marked(tf, o);
    if (!item.must) E.E40(label);
    if (item.must.due_at) return 'same';
    item.must.due_at = nowIso();
    if (given(o.text)) item.must.due_text = line(String(o.text), 'text');
  } else throw new Error('part는 goal·ask·move·answer·row·done·checkpoint·raise·must·due 중 하나입니다.');
  ctx.save(tf);
  return 'saved';
}
// Someone told the person of a marked thing (the secretary, by its own channel): kept, so it is told once.
export function told(ctx, tf, o) {
  const { item, label } = marked(tf, o);
  if (!item.must) E.E40(label);
  if (item.must.told_at) return { same: true, at: item.must.told_at, label };
  item.must.told_at = nowIso();
  if (given(o.via)) item.must.told_via = line(String(o.via), 'via');
  ctx.save(tf);
  return { same: false, at: item.must.told_at, label };
}
// Every marked thing still waiting on the person in the open TFs (name: only that one): an ask on the board, or a
// current member line.
export function marks(tfs, name = null) {
  const out = [];
  for (const tf of tfs.filter((t) => isOpen(t) && (!name || t.name === name))) {
    const manager = address(managerNow(tfs, tf));
    for (const a of tf.asks || [])
      if (a.must) out.push({ tf: tf.name, tfTitle: tf.title, manager, kind: 'ask', ref: a.key, title: a.title || a.text, since: a.since || a.at, must: a.must });
    for (const m of current(tf))
      if (m.must)
        out.push({
          tf: tf.name,
          tfTitle: tf.title,
          manager,
          kind: 'row',
          ref: m.role,
          title: m.role,
          since: m.status === '기다림' && m.status_at ? m.status_at : m.must.at,
          must: m.must,
        });
  }
  return out;
}
// One mark as a line of text (status, marks).
export function markLine(must, since) {
  return [
    `필수 확인: '${must.text}'(붙인 때 ${must.at})`,
    ...(must.check_at ? [`확인 시각 ${must.check_at}`] : []),
    ...(since ? [`기다린 시간 ${ago(since)}`] : []),
    ...(must.due_at ? [`조건 됨 ${must.due_at}${must.due_text ? `(${must.due_text})` : ''}`] : []),
    must.told_at ? `알렸음 ${must.told_at}${must.told_via ? `(${must.told_via})` : ''}` : '아직 알리지 않음',
  ].join(' · ');
}

// The state of one conversation's turn: whether one runs now (its own report says so, core/self-report.mjs, or a
// command-line turn's lock has a living owner, core/app-turn.mjs, whatever the app) and how the last turn ended.
export { lastTurn, turnBase };
export function running(project, member) {
  try {
    if (member.id)
      return (
        reportOf(project, { host: member.host, id: member.id })?.running === true ||
        heldBy(turnBase(project, member.host, member.id))
      );
    if (member.slot) return heldBy(turnFile(project, `new-${member.slot}`));
  } catch {
    /* no state folder yet */
  }
  return false;
}
// The conversation's own report of its last turn ({kind, line, at}): only when it is not running and its last turn
// ended with a status line.
export function lastReport(project, host, id) {
  const r = reportOf(project, { host, id });
  return r && !r.running && r.last?.outcome === 'ok' && r.last.kind
    ? { kind: r.last.kind, line: r.last.line ?? null, at: r.last.at }
    : null;
}
// The state of the conversation on a line (core/conversation-state.mjs), or null: none on it, or one being started.
// kept: the last answers for its TF (keptStates).
const factOf = (project, m, kept) =>
  !m.id || m.slot ? null : running(project, m) ? ON : stateNow(project, m.host, m.id, kept[address(m)]);
// What the environment holding the conversations says became of them (facts, askStates), put on their lines as gone, so that
// the history has it: one closed or crashed, until it is on again. Not one being closed or started here, nor one that
// crashed and yet takes a message by a turn run for it.
function noteStates(project, name, facts) {
  const said = (m) => {
    const fact = m.id && !m.slot && !closingKey(m) ? facts.get(address(m)) : null;
    if (fact?.state === 'on' || fact?.state === 'asleep') return m.gone ? 'back' : null;
    if (!fact?.answered || !['crashed', 'closed'].includes(fact.state)) return null;
    if (m.gone?.of === address(m) && m.gone.state === fact.state) return null;
    return fact.state === 'crashed' && wakesByTurn(project, m.host, m.id) ? null : fact;
  };
  const tf = allTfs(project).find((t) => t.name === name);
  if (!tf || !current(tf).some(said)) return false;
  return withTf(project, (ctx) => {
    const now = ctx.get(name);
    for (const m of now ? current(now) : []) {
      const fact = said(m);
      if (fact === 'back') delete m.gone;
      else if (fact)
        m.gone = { of: address(m), state: fact.state, at: fact.closed?.at ?? fact.since, by: fact.closed?.by ?? null, seen_at: nowIso() };
    }
    if (now) ctx.save(now);
    return true;
  });
}
// The states of the conversations on a TF's lines asked (timeout: how long, ms), kept, and put on the lines; the board drawn
// when they changed. No lock is held meanwhile. Returns the TF as it is then.
export function askTf(project, tf, timeout = ASK) {
  const asked = current(tf).filter((m) => m.id && !m.slot);
  quietly(() => {
    const facts = askStates(project, asked, { timeout }),
      changed = keepStates(project, tf.name, facts);
    if (!noteStates(project, tf.name, facts) && (changed || dateUndrawn(project, tf.name))) drawNow(project, tf.name);
  });
  return allTfs(project).find((t) => t.name === tf.name) || tf;
}
// Whether the board as drawn last shows other lines to go on with, or to look at, than there are now: time passed, and nothing was
// saved.
function dateUndrawn(project, name) {
  const text = optionalRead(path.join(tfDir(project, name), 'board.js')),
    dated = (rows) => JSON.stringify(rows.map((r) => [r.track_id, Boolean(r.resume), typeof r.stale === 'number']));
  if (!text) return false;
  const tf = allTfs(project).find((t) => t.name === name);
  let drawn;
  try {
    drawn = dated(JSON.parse(text.slice('tfBoard('.length, text.lastIndexOf(');'))).rows);
  } catch {
    return false; // not one this draws
  }
  return drawn !== dated(boardData(project, tf).rows);
}
// What the member's report says of its app process, context size, automatic compaction and last error
// (core/self-report.mjs); null for what is not known.
function physical(project, m) {
  const r = m.id ? reportOf(project, { host: m.host, id: m.id }) : null;
  return {
    alive: r?.alive ?? null,
    tokens: r?.tokens ?? null,
    autoCompactOff: r?.autoCompactOff ?? null,
    error: r?.last?.error ?? null,
  };
}
const COMPACT_OFF = '경고: 자동 컴팩트가 꺼져 있음(DISABLE_AUTO_COMPACT=1). 한도에 닿으면 멈춥니다';
function physicalLines(project, m) {
  const p = physical(project, m);
  return [
    ...(p.tokens === null ? [] : [`컨텍스트 ${Math.round(p.tokens / 10000)}만 토큰`]),
    ...(p.error ? [`오류: ${p.error}`] : []),
    ...(p.autoCompactOff ? [COMPACT_OFF] : []),
  ];
}
export const address = (who) => (who?.id ? `${who.host}:${who.id}` : null);
// A member line as its work session tells it now, for everything that shows it: name (its work branch, with the session
// when the manager works in another; its role without one), place ('<session>/<branch>' or null), worker ('here',
// 'away': on a branch that is not the track's, 'starting', 'none'), todo ({open, due, overdue} of the track or null),
// next (the branch's), contract (trackFacts), status (the line's, but 진행 while one at rest runs a turn), state (factOf),
// resume (none on it, or one at rest, and a date has come), stale (staleDays), closed (its branch, an older line's), unread (why the
// session cannot be read).
// How many days a line has stood still, when it is one to look at (is it to be taken out?): no turn, record or date to look
// again for over three days, on the roster for as long, and not being started or closed. null else.
const DAY = 86400000,
  STALE_AFTER = 3 * DAY;
function staleDays(project, m, facts) {
  if (m.slot || closingKey(m) || running(project, m) || facts?.todo.due) return null;
  const times = [facts?.last?.at, lastTurn(project, m.host, m.id)?.ended, m.added_at].map((at) => Date.parse(at)).filter(Number.isFinite),
    still = Date.now() - Math.max(...times);
  return still > STALE_AFTER ? Math.floor(still / DAY) : null;
}
function viewOf(project, m, kept, home) {
  const base = {
    name: radarRole(m.role),
    place: null,
    worker: m.slot ? 'starting' : m.id ? 'here' : 'none',
    status: isResting(m) && running(project, m) ? '진행' : m.status,
    state: factOf(project, m, kept),
  };
  const none = { todo: null, next: '', contract: null, resume: false, stale: null, closed: false, unread: '' };
  if (!m.branch) return { ...base, ...none, stale: staleDays(project, m) };
  const facts = trackFacts(project, m),
    place = trackOf(m),
    track = { ...base, ...none, name: m.session === home ? m.branch : place, place };
  if (facts.error) return { ...track, unread: facts.error };
  track.stale = staleDays(project, m, facts);
  if (!branchOpen(facts.status)) return { ...track, closed: true };
  const at = base.worker === 'here' ? placeOf(project, m.host, m.id) : null,
    away = at && !at.error && !onTrack(sessionFacts(project, m.session).headers, at, m);
  const { due } = facts.todo;
  return {
    ...track,
    ...(away ? { worker: 'away', at: `${at.session}/${at.branch || '메인'}` } : {}),
    todo: facts.todo,
    next: facts.next,
    contract: facts.contract,
    resume: (base.worker === 'none' || (isResting(m) && !running(project, m))) && Boolean(due) && due <= today(locations(project).timezone),
  };
}
const homeOf = (project, tf) => {
  const manager = managerIn(project, tf);
  return (manager?.id && placeOf(project, manager.host, manager.id)?.session) || null;
};
// The conversations that could not be closed or put to sleep, with why.
const stuck = (m) => (m.closing?.why ? m.closing : m.leaving?.why ? m.leaving : null);
const unclosed = (tf) => seated(tf).filter(stuck);
const stuckKind = (project, m) => (toRest(project, m) ? 'wait' : 'end');
const stuckText = (project, m) =>
  `${
    stuckKind(project, m) === 'wait'
      ? stuck(m).unsure ? '휴면이 되었는지 확인하지 못함' : '휴면으로 두지 못함'
      : stuck(m).unsure ? '닫혔는지 확인하지 못함' : '닫지 못함'
  }: ${stuck(m).why}`;

// A state as the board says it, in the form the project's state command answers.
const shownState = ({ state, since, moved_to, closed, resumable, why }) => ({ state, since, moved_to, closed, resumable, why });

// ②-9 the board: board.html (the asset, written again when it differs) and board.js.
// `folder`: where the conversations run (the project), for the command that goes on with one.
export function boardData(project, tf) {
  const kept = keptStates(project, tf.name);
  return {
    name: tf.name,
    title: tf.title,
    goal: tf.goal || '',
    status: tf.status,
    closed_at: tf.closed_at || null,
    folder: project,
    asks: tf.asks || [],
    recent: tf.recent || [],
    checkpoint: checkpointState(tf),
    closing: unclosed(tf).map((m) => ({
      place: trackOf(m),
      host: m.host,
      id: m.id || null,
      kind: stuckKind(project, m),
      why: stuck(m).why,
      unsure: Boolean(stuck(m).unsure),
      tried_at: stuck(m).tried_at || null,
    })),
    rows: current(tf).map((m) => [m, viewOf(project, m, kept)]).map(([m, v]) => ({
      role: m.role,
      track_id: m.track_id || null,
      status: v.status,
      next: m.next || '',
      detail: m.detail || '',
      host: m.host,
      id: m.id || null,
      session: m.session || null,
      pending: Boolean(m.slot),
      place: v.place,
      worker: v.worker,
      state: v.state && shownState(v.state),
      todo: v.todo,
      resume: v.resume,
      stale: v.stale,
      closed: v.closed,
      unread: Boolean(v.unread),
      contract: v.contract,
      ...(m.waiting ? { waiting: m.waiting } : {}),
      ...(m.failed ? { failed: m.failed } : {}),
      running: running(project, m),
      report: lastReport(project, m.host, m.id) || null,
      ...physical(project, m),
      updated_at: m.updated_at || null,
      status_at: m.status_at || null,
      ...(m.refs ? { refs: m.refs } : {}),
      ...(m.must ? { must: m.must } : {}),
      ...(m.model ? { model: m.model } : {}),
      ...(m.effort ? { effort: m.effort } : {}),
    })),
    updated_at: tf.updated_at || nowIso(),
  };
}
// The board page carries the version of the core that last changed it (<meta name="head-tf-board">).
// A core draws its page over one of the same or a lower version (or none: 0.10.0-0.10.2 wrote none),
// never over a higher one: a TF that an older core still writes to keeps the newer page. board.js
// is always written.
const BOARD_MARK = /<meta name="head-tf-board" content="([0-9.]+)">/;
export const boardVersion = (html) => (BOARD_MARK.exec(html || '') || [])[1] || null;
export function newerBoard(a, b) {
  const x = String(a || '0').split('.').map(Number),
    y = String(b || '0').split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
export function renderBoard(project, tf) {
  const dir = tfDir(project, tf.name);
  fs.mkdirSync(dir, { recursive: true });
  const html = fs.readFileSync(BOARD_ASSET, 'utf8'),
    target = path.join(dir, 'board.html');
  let was = null;
  try {
    was = fs.readFileSync(target, 'utf8');
  } catch {
    /* not written yet */
  }
  if (was !== html && !newerBoard(boardVersion(was), boardVersion(html))) atomicText(target, html);
  atomicText(path.join(dir, 'board.js'), `tfBoard(${JSON.stringify(boardData(project, tf))});\n`);
}

// ②-7 status: the TF as text (status; status --key/--role opens one ask or member line whole).
// One line, as long as everything on it is one line; an ask or a member line with several lines of text, options,
// items or refs is its first line and a block for each, the options, items and refs as they are given to board.
const several = (text) => String(text || '').includes('\n');
const block = (label, lines) => (lines?.length ? [`  ${label}:`, ...lines.map((l) => (l ? `    ${l}` : ''))] : []);
const refLines = (refs) => refs?.map((r) => (r.label ? `${r.label}|${r.path}` : r.path));
function askLine(a) {
  const head = `[${a.key}] ${a.title || a.text}${a.recommend ? ` (추천: ${a.recommend})` : ''}`;
  const must = a.must ? markLine(a.must, a.since || a.at) : '';
  if (!a.settles && !a.options && !a.items && !a.refs && !several(a.text))
    return `${head}${a.title && a.text ? ` — ${a.text}` : ''}${a.waiting ? ` (기다리는 일: ${a.waiting})` : ''}${must ? ` · ${must}` : ''}`;
  return [
    head,
    ...(must ? [`  ${must}`] : []),
    ...block('내용', a.title && a.text ? a.text.split('\n') : []),
    ...block('추천대로 하면 정해지는 것', a.settles?.map((s) => `- ${s}`)),
    ...block('승인할 것', refLines(a.targets)),
    ...block('선택지', a.options?.map((p) => `${p.rec ? '* ' : ''}${p.label}${p.note ? ` | ${p.note}` : ''}`)),
    ...block('항목', a.items?.map((t) => `${t.name} | ${t.why || ''} | ${t.rec}${t.alt ? ` | ${t.alt}` : ''}`)),
    ...block('모르는 것', a.unknown?.map((s) => `- ${s}`)),
    ...(a.waiting ? [`  기다리는 일: ${a.waiting}`] : []),
    ...block(a.settles ? '세부 (승인 범위 밖)' : '근거', refLines(a.refs)),
  ].join('\n');
}
const todoLine = ({ open, due, overdue }) =>
  [`작업 todo ${open}건`, due && `가장 이른 기한 ${due}`, overdue && `기한 지난 ${overdue}건`].filter(Boolean).join(', ');
// The two lines of a TF taken in, side by side; max: each cut at so many characters.
export const PAIR_SHOWN = 120;
export function pairText({ expects, doing }, max = Infinity) {
  const cut = (text) => {
    const chars = [...String(text ?? '')];
    return chars.length > max ? `${chars.slice(0, max).join('')}…` : chars.join('');
  };
  return `기대: ${cut(expects)} · 하는 일: ${cut(doing)}`;
}
// What a line keeps of them, while the TF taken in is the one below it.
const pairOf = (m, lower) => (m?.adopted && m.adopted.tf === lower?.name ? m.adopted : null);
// The same for the start text of a manager: of each TF taken in below this one, and of this one in the TF above.
function pairLines(project, tf) {
  const tfs = allTfs(project),
    above = lineAbove(tfs, tf),
    own = pairOf(above?.member, tf);
  return [
    ...(own ? [`이 TF를 영입한 위 TF '${above.tf.title}' — ${pairText(own, PAIR_SHOWN)}`] : []),
    ...current(tf).flatMap((m) => {
      const lower = below(tfs, m),
        pair = pairOf(m, lower);
      return pair ? [`영입한 아래 TF '${lower.title}'(${trackOf(m)}) — ${pairText(pair, PAIR_SHOWN)}`] : [];
    }),
  ];
}
// The requests to take in a TF that wait for an answer, this one's and those to it. The one asked is not shown what the other wrote.
const requestLines = (project, tfs, tf) => [
  ...requestsOf(tfs, tf).map((r) => {
    const { title } = tfs.find((t) => t.name === r.tf);
    return `보낸 영입 요청: 관리 TF '${title}'(${r.tf}) · ${dayOf(project, r.at)}에 남김 · 기대: ${r.expects}`;
  }),
  ...tfs.flatMap((upper) =>
    requestsOf(tfs, upper)
      .filter((r) => r.tf === tf.name)
      .map(
        (r) =>
          `받은 영입 요청: 관리 TF '${upper.title}'(${upper.name}) · ${dayOf(project, r.at)}에 남김 · 위 관리자가 한 줄을 적어 두었고, 수락하며 자기 줄을 적으면 보인다 · accept --name ${upper.name} --doing <…> 또는 decline --name ${upper.name} --reason <…>`,
      ),
  ),
];
// The decision items of a TF, each whole.
export const openAsks = (tf) => (tf.asks || []).map((a) => `- ${askLine(a)}`);
function memberLine(project, m, kept, tfs) {
  const v = viewOf(project, m, kept),
    lower = below(tfs, m);
  const last = lastTurn(project, m.host, m.id);
  const report = lastReport(project, m.host, m.id);
  const blocks = m.refs || several(m.detail);
  const head = [
    ...(v.place && m.role === m.branch ? [] : [m.role]),
    ...(v.place ? [v.place] : []),
    v.status,
    v.worker === 'starting' ? '띄우는 중' : m.id ? `대화 ${address(m)}` : `대화 없음${m.waiting ? '' : ' · 관리자가 붙일 차례'}`,
    ...(v.state ? [stateText(project, v.state, { role: m.role })] : []),
    ...(v.worker === 'away' ? [`대화가 지금 '${v.at}'에 있음`] : []),
    ...(v.closed ? ['브랜치 닫힘'] : []),
    ...(v.unread ? [`세션 기록을 읽지 못함(${v.unread})`] : []),
    ...(v.next ? [`다음(기록): ${v.next}`] : []),
    ...(v.contract ? [`계약: ${briefText(v.contract)}`] : []),
    ...(lower ? [`아래 TF '${lower.title}' 정할 것 ${(lower.asks || []).length}건`] : []),
    ...(pairOf(m, lower) ? [pairText(m.adopted)] : []),
    ...(v.todo ? [todoLine(v.todo)] : []),
    ...(m.waiting?.for ? [`기다리는 것: ${m.waiting.for}`] : []),
    ...(v.resume ? ['이어 갈 때'] : []),
    ...(v.stale === null ? [] : [`내보낼지 볼 것(${v.stale}일)`]),
    ...(m.failed ? [`띄우기 실패: ${m.failed.why}`] : []),
    ...(m.next ? [`현황판: ${m.next}`] : []),
    ...(m.detail && !blocks ? [`상세: ${m.detail}`] : []),
    ...(modelLine(m) ? [modelLine(m)] : []),
    ...(running(project, m) ? ['도는 중'] : []),
    ...(last ? [`마지막 턴: ${last.result}${last.ended ? ` ${last.ended}` : ''}`] : []),
    ...(report ? [`자가보고: [${report.kind}]${report.line ? ` ${report.line}` : ''}`] : []),
    ...physicalLines(project, m),
    ...(m.must ? [markLine(m.must, m.status === '기다림' && m.status_at ? m.status_at : m.must.at)] : []),
  ].join(' · ');
  if (!blocks) return head;
  return [head, ...block('상세', m.detail ? m.detail.split('\n') : []), ...block('근거', refLines(m.refs))].join('\n');
}
const stuckLine = (project, m) =>
  `- ${trackOf(m)} · 대화 ${address(m)} · ${stuckKind(project, m) === 'wait' || stuck(m).unsure ? stuckText(project, m) : stuck(m).why} · 시도 ${stuck(m).tried_at}`;
const stuckHead = (n) => `## 닫거나 쉬게 하지 못한 대화 (${n})`;
function statusLines(project, tf, above) {
  const tfs = allTfs(project),
    kept = keptStates(project, tf.name),
    upper = lineAbove(tfs, tf),
    taken = pairOf(upper?.member, tf),
    manager = address(managerOf(tfs, tf)) || (lineAbove(tfs, tf) ? `(지금 없음. 관리자에게 온 말은 ${address(managerNow(tfs, tf))}에게 감)` : '(없음)');
  const head = [
    `# 관리 TF '${tf.title}' (${tf.name}) — ${isOpen(tf) ? '열림' : `닫힘${tf.closed_at ? ` ${tf.closed_at}` : ''}`}`,
    `목표: ${tf.goal || '(없음)'}`,
    `관리자: ${manager} · 권한: ${tf.permission}`,
    ...(above ? [`위 TF: '${above.tf.title}'의 구성원 '${above.member.role}'`] : []),
    ...(taken ? [`영입한 TF: '${upper.tf.title}' · ${pairText(taken)}`] : []),
    ...requestLines(project, tfs, tf),
  ];
  const c = checkpointState(tf);
  if (c)
    head.push(
      `체크포인트${c.title ? ` '${c.title}'` : ''}: 돌아옴 ${c.back}/${c.roles.length}${c.roles.length ? ` (${c.roles.map((r) => `${r.role} ${r.left ? '빠짐' : r.back ? '돌아옴' : '아직'}`).join(', ')})` : ''} · ${c.raised_at ? `올림 ${c.raised_at}${c.early ? ` (먼저: ${c.early})` : ''}` : '모으는 중(다 돌아오면 raise)'}`,
    );
  const asks = openAsks(tf);
  const members = current(tf).map((m) => `- ${memberLine(project, m, kept, tfs)}`);
  const recent = (tf.recent || []).map(
    (r) => `- [${r.kind}] ${r.track ? `${r.track}: ` : ''}${r.text}${r.record ? ` · read entry ${r.record}, branch: null` : ''}${r.ask ? ` · 안건 전체 ${answeredFile(project, tf, r.ask)}` : ''}`,
  );
  const closing = unclosed(tf).map((m) => stuckLine(project, m));
  return { head, asks, members, recent, closing };
}
function joinStatus({ head, asks, members, recent, closing }) {
  return [
    ...head,
    `## 정할 것 (${asks.length})`,
    ...asks,
    `## 구성원 (${members.length})`,
    ...members,
    `## 최근`,
    ...recent,
    ...(closing.length ? [stuckHead(closing.length), ...closing] : []),
  ].join('\n');
}
// above ({tf, member}): the reader's place in another TF, when it has one beside this.
export const statusText = (project, tf, above = null) => joinStatus(statusLines(project, tf, above));
// status --key K / --role R: one ask or one current member line, whole (the role as the radar writes it too).
export function statusItem(project, tf, o) {
  const { item } = marked(tf, o);
  if (given(o.key)) return askLine(item);
  const tfs = allTfs(project),
    lower = below(tfs, item);
  return [
    memberLine(project, item, keptStates(project, tf.name), tfs),
    ...(stuck(item) ? [stuckHead(1), stuckLine(project, item)] : []),
    ...block('아래 TF 정할 것', lower && openAsks(lower).flatMap((a) => a.split('\n'))),
  ].join('\n');
}
// ── history: what happened to the tracks of a TF, open or closed ──
const TRACKS_SHOWN = 20;
const WHO = { manager: '관리자', member: '구성원', tool: '도구', user: '사용자' };
const howOf = ({ how, into }) => (how ? `(${how}${into ? `: ${into}` : ''})` : '');
// One track from its events, in the order they happened: its last line, the conversation last on it, and how it stands.
function trackOfEvents(project, tf, events) {
  const last = events.at(-1),
    line = seated(tf).find((m) => m.track_id === last.track_id),
    at = line ? { ...last, role: line.role, session: line.session, branch: line.branch } : last,
    left = events.findLast((e) => e.event === '내보냄' || e.event === '마감'),
    now = line && line.branch ? trackFacts(project, line).last : null;
  return {
    ...at,
    events,
    line,
    conversation:
      (line ? address(line) : left?.conversation) ||
      H.partiesOf(events.findLast((e) => H.partiesOf(e).length) || {})[0] ||
      null,
    record: (now && H.recordId(line, now.at)) || events.findLast((e) => e.record)?.record.id || '',
    stands: line ? (line.closing?.kind === 'end' ? '닫는 중' : '명단에 있음') : left ? [left.event, dayOf(project, left.at)].filter(Boolean).join(' ') + howOf(left) : '명단에 없음',
  };
}
function trackLines(project, t, facts) {
  const ref = parsePreviousRef(t.conversation),
    fact = ref && (running(project, ref) ? ON : facts.get(address(ref))),
    // Nothing to bring back: it is on its line and takes messages, it cannot be opened again, or its track is not known.
    there = !fact || !t.branch || fact.resumable === false || (address(t.line) === t.conversation && ['on', 'asleep'].includes(fact.state));
  return [
    `- ${[t.role, t.branch ? trackOf(t) : '작업 브랜치 없음', `트랙 ${t.track_id.slice(0, 8)}`, t.stands].join(' · ')}`,
    `  ${[
      ...(ref ? [`대화 ${t.conversation}`, stateText(project, fact, { role: t.role })] : ['대화 없음']),
      ...(t.record ? [`마지막 기록 ${t.record}`] : []),
      ...(there ? [] : [`불러오기: recall --conversation ${t.conversation} --why <까닭>`]),
    ].join(' · ')}`,
  ];
}
// t: its track. A branch that is not the track's is said: an older line was not one branch.
const eventLine = (e, time, t) =>
  `  - ${[
    `${e.at ? time(e.at) : '때 모름'} ${e.event}${howOf(e)}`,
    // One filled in that does not say which is not one without.
    ...(e.filled && !e.conversation && !e.previous ? [] : [`${e.conversation || '대화 없음'}${e.previous ? ` ← ${e.previous}` : ''}`]),
    WHO[e.by?.who] || WHO.tool,
    // Of a crash: when it was, as the environment holding it said (the event has when it was seen).
    ...(e.reason ? [e.event === '이상 종료' ? `꺼진 때 ${time(e.reason)}` : flat(e.reason)] : []),
    ...(e.branch && !sameTrack(e, t) ? [`브랜치 ${trackOf(e)}`] : []),
    ...(e.record ? [`기록 ${e.record.id}`] : []),
    ...(e.late || e.filled ? ['나중에 채움'] : []),
    ...(H.GUESSED[e.source] ? [H.GUESSED[e.source]] : []),
  ].join(' · ')}`;
// The tracks of a TF, the ones something happened to last first (all: every one of them), or the ones chosen (one of
// role, conversation, track: the start of its ID) with all that happened to them.
export function historyText(project, tf, { role, conversation, track, all = false } = {}) {
  const groups = new Map();
  for (const e of H.historyOf(project, tf.name)) groups.set(e.track_id, [...(groups.get(e.track_id) || []), e]);
  const tracks = [...groups.values()].map((events) => trackOfEvents(project, tf, events)).reverse(),
    time = clock(locations(project).timezone),
    named = role && role.trim(),
    chosen = role || conversation || track;
  const last = (t) => Date.parse(t.events.findLast((e) => e.at)?.at) || 0;
  tracks.sort((a, b) => last(b) - last(a));
  const picked = !chosen
    ? tracks
    : tracks.filter((t) =>
        conversation
          ? t.events.some((e) => H.partiesOf(e).includes(conversation))
          : track
            ? t.track_id.startsWith(track)
            : [t.role, radarRole(t.role), t.branch, trackOf(t)].includes(named),
      );
  if (!picked.length && conversation) E.E84(conversation);
  if (!picked.length && chosen) fail('E0', `이 TF의 이력에 '${named || track}' 트랙이 없습니다. 모두 보려면 history --name ${tf.name} --all입니다.`);
  const shown = chosen || all ? picked : picked.slice(0, TRACKS_SHOWN),
    refs = new Map(shown.filter((t) => t.conversation).map((t) => [t.conversation, parsePreviousRef(t.conversation)])),
    facts = askStates(project, [...refs.values()]);
  return [
    `# 이력: ${tf.title} (트랙 ${tracks.length}개)`,
    ...shown.flatMap((t) => [...trackLines(project, t, facts), ...(chosen ? t.events.map((e) => eventLine(e, time, t)) : [])]),
    ...(shown.length < picked.length ? [`외 ${picked.length - shown.length}개`] : []),
  ].join('\n');
}
// history-fill: the history of every TF (name: of one) filled in from what was kept of the time before it (core/tf-history.mjs).
// dry: nothing is written. Text.
export function fillText(project, { name, dry = false } = {}) {
  const fillAll = (tfs, save) =>
    tfs
      .filter((tf) => !name || tf.name === name)
      .map((tf) => {
        const said = H.fill(project, tf, { dry });
        if (said.save) save(tf);
        return { tf, ...said };
      });
  const only = () => {
    const tfs = allTfs(project);
    for (const tf of tfs) H.seen(tf);
    return fillAll(tfs);
  };
  const filled = dry ? only() : withTf(project, (ctx) => fillAll(ctx.tfs, ctx.save)),
    total = filled.flatMap(({ added }) => Object.values(added)).reduce((a, b) => a + b, 0);
  return [
    `# 이력 채우기${dry ? '(미리 보기: 쓰지 않음)' : ''}: 더한 사건 ${total}개`,
    ...filled.map(
      ({ tf, tracks, added, there, unread }) =>
        `- ${tf.title} (${tf.name}${isOpen(tf) ? '' : ', 닫힘'}) · 트랙 ${tracks}개 · ${Object.entries(H.FILLED_FROM)
          .map(([key, label]) => `${label} +${added[key]}(있던 것 ${there[key]})`)
          .join(' · ')}${unread.length ? ` · 읽지 못한 세션: ${unread.join(', ')}` : ''}`,
    ),
  ].join('\n');
}
// The radar (관리 TF 레이더): the TF as three lines of names and one-word states, put in front of a manager's turn
// when it changed since the manager last saw it, and once beside its instructions at a start, compact or /clear
// (instructions/TF_MANAGER.md says how to read it):
//   [tf:<name> cp:<back>/<gathered> | cp:done]
//   ask: <key>[!must] …
//   mem: <track>=<state>[/<kind>][/away|/closed|/unread][/contract][/below<n>][/asleep|/moved|/shut|/crashed|/lost][/due][/stale][>][~[due]][!][must][(<to-dos>[,<MM-DD>][,late<n>])] …
//   end: <session>/<branch> "<recap>" read entry <record ID>, branch: null   each track closed since the manager last saw the TF
//   close: <session>/<branch> 닫지 못함: <why>                 each conversation that could not be closed
//   rest: <session>/<branch> 휴면으로 두지 못함: <why>          each one that could not be put to sleep
//   (닫혔는지, 휴면이 되었는지 확인하지 못함: whether it was is not known)
// <track>: the line's work branch, with its session when the manager works in another; a line without one, its role.
// ~: no conversation on it; ~due: and its earliest date has come; /due: the same of one at rest. (…): the work to-dos left on the branch.
// /asleep to /lost: its conversation is off (STATE_MARK); /lost: it cannot be opened again.
// /stale: it has stood still for over three days with no date to look again.
// /contract: a merged contract or a question of the track waits for the manager's answer.
// /below<n>: n decision items are open in the TF right below the track; none, no mark. No warning by itself.
// /<kind>: the member's own report of its last turn (report, ask, done) written after its row last changed;
// > (its turn running now) comes and goes by itself: the seen comparison leaves it out.
// A state question that got no answer is no change either: the last answer there was is compared, and kept as seen.
// What the manager last saw is kept per TF in .head/state/tf-seen/<TF>.json, with the manager conversation that
// saw it: {manager: 'host:id', text, head, asks: {key: token}, mem: {role: token}, at, tf_at: updated_at of the
// tf.json it was made from}. Only the manager's own
// outputs write it (the start hook's radar, the turn's radar, board, the whole status, promote).
const RADAR_STATE = { 진행: 'run', 기다림: 'wait', 막힘: 'block', 끝남: 'done' };
const WARN = new Set(['block', 'err']);
const TURN_FAILED = new Set(['failed', 'denied']);
const radarHead = (tf) => {
  const c = checkpointState(tf);
  return `tf:${tf.name}${!c ? '' : c.raised_at ? ' cp:done' : ` cp:${c.back}/${c.roles.length}`}`;
};
const askToken = (a) => `${a.key}${a.must ? '!must' : ''}`;
const PROJECTED = new Set(['report', 'ask', 'done']);
// What says of a conversation that it is off, beside its line.
const STATE_MARK = { asleep: '/asleep', moved: '/moved', closed: '/shut', crashed: '/crashed' };
const stateMark = (fact) => (fact?.resumable === false ? '/lost' : STATE_MARK[fact?.state] || '');
// A running mark or falling asleep alone is no change (names and ask keys never hold '>' or '=': RADAR_MARKS, KEY).
const transient = (s) =>
  String(s ?? '')
    .replace(/>/g, '')
    .replace(/(=\S*?)\/asleep/g, '$1');
// The one place that reads how a member's conversation runs (its command-line turn lock and last turn).
function memberToken(project, m, kept, home, tfs) {
  const v = viewOf(project, m, kept, home),
    waiting = below(tfs, m)?.asks?.length || 0;
  const turning = running(project, m);
  const word = m.id && TURN_FAILED.has(lastTurn(project, m.host, m.id)?.result) ? 'err' : RADAR_STATE[v.status] || v.status;
  // Its own report, when written after its row last changed (an ask warns).
  const since = Date.parse(m.updated_at);
  const r = word !== 'err' && m.id ? lastReport(project, m.host, m.id) : null;
  const shown = r && PROJECTED.has(r.kind) && r.at > (Number.isFinite(since) ? since : 0) ? r : null;
  const kindPart = shown ? `/${shown.kind}` : '';
  const where = v.unread ? '/unread' : v.closed ? '/closed' : v.worker === 'away' ? '/away' : '';
  const none = v.worker === 'none' ? `~${v.resume ? 'due' : ''}` : '',
    due = v.resume && !none ? '/due' : '',
    stale = v.stale === null ? '' : '/stale';
  // A merged contract, a question, or the side of the one who subcontracted waits for the manager.
  const contract =
    v.contract && (v.contract.turn === 'given' || v.contract.questions || v.contract.stage === 'unread') ? '/contract' : '';
  const off = stateMark(v.state);
  // A member still being started with no start lock: its start stopped.
  const stopped = v.worker === 'starting' && !turning;
  const warn = WARN.has(word) || stopped || where || contract || (off && off !== STATE_MARK.asleep) || v.resume || stale || v.todo?.overdue || shown?.kind === 'ask';
  const { open, due: day, overdue } = v.todo || {};
  const todo = v.todo ? `(${open}${day ? `,${day.slice(5)}` : ''}${overdue ? `,late${overdue}` : ''})` : '';
  return `${v.name}=${word}${kindPart}${where}${contract}${waiting ? `/below${waiting}` : ''}${off}${due}${stale}${turning ? '>' : ''}${none}${warn || m.must ? '!' : ''}${m.must ? 'must' : ''}${todo}`;
}
const endedLine = (r) =>
  `end: ${r.track} "${r.text}"${r.record ? ` read entry ${r.record}, branch: null` : ''}${r.must ? ` !must 필수 확인: "${r.must}"` : ''}`;
export function radarRows(project, tf) {
  const home = homeOf(project, tf),
    kept = keptStates(project, tf.name),
    held = heldStates(kept),
    tfs = allTfs(project),
    tokens = (states) => current(tf).map((m) => [m.role, memberToken(project, m, states, home, tfs)]);
  return {
    head: `[${radarHead(tf)}]`,
    asks: (tf.asks || []).map((a) => [a.key, askToken(a)]),
    mem: tokens(kept),
    // The same by the last answers there were: what is compared with what was seen, and kept as seen.
    held: tokens(held),
    ended: unseenTracks(project, tf).map(endedLine),
    closing: unclosed(tf).map((m) =>
      `${stuckKind(project, m) === 'wait' ? 'rest' : 'close'}: ${trackOf(m)} ${stuckText(project, m)}`,
    ),
  };
}
// The radar as text; with `seen` (what the manager last saw), a changed line is marked * and so is the head when
// the checkpoint changed or a line is gone.
export function radarText(rows, seen = null) {
  const mark = (was, list, held = list) =>
    list.map(([id, token], i) => (seen && transient(was?.[id]) !== transient(held[i][1]) ? `*${token}` : token));
  const gone = (was, list) => Object.keys(was || {}).some((id) => !list.some(([k]) => k === id));
  const head =
    seen && (seen.head !== rows.head || gone(seen.asks, rows.asks) || gone(seen.mem, rows.mem)) ? `*${rows.head}` : rows.head;
  const labeled = (label, tokens) => [label, ...tokens].join(' ');
  return [head, labeled('ask:', mark(seen?.asks, rows.asks)), labeled('mem:', mark(seen?.mem, rows.mem, rows.held)), ...rows.ended, ...rows.closing].join('\n');
}
// board's answer: what it did and the whole TF counted, on one line.
export function radarAck(tf, part) {
  const members = current(tf);
  const counts = ['진행', '기다림', '막힘', '끝남']
    .map((s) => [RADAR_STATE[s], members.filter((m) => m.status === s).length])
    .filter(([, n]) => n)
    .map(([word, n]) => `${n}${word}`);
  return `ok(${part}) [${[radarHead(tf), `${(tf.asks || []).length}ask`, ...(members.length ? [counts.join(' ')] : [])].join(' | ')}]`;
}
const seenFile = (project, tf) => noSymlink(path.join(locations(project).state, 'tf-seen', `${validName(tf.name)}.json`));
// What this manager conversation last saw of the TF; null when it saw none (or the file is another's or broken).
function seenOf(project, tf, host, id) {
  try {
    const seen = JSON.parse(fs.readFileSync(seenFile(project, tf), 'utf8'));
    return seen?.manager === `${host}:${id}` && typeof seen.text === 'string' ? seen : null;
  } catch {
    return null;
  }
}
function writeSeen(project, tf, host, id, rows) {
  atomicJSON(seenFile(project, tf), {
    manager: `${host}:${id}`,
    text: radarText({ ...rows, mem: rows.held, ended: [] }),
    head: rows.head,
    asks: Object.fromEntries(rows.asks),
    mem: Object.fromEntries(rows.held),
    at: nowIso(),
    tf_at: tf.updated_at,
  });
}
// Whether this manager has seen the TF as it is now: its radar, and every closed track.
export function sawAll(project, tf, { host, id }) {
  const seen = seenOf(project, tf, host, id);
  return unchanged(seen, radarRows(project, tf));
}
// Nothing in the radar the manager has not seen: no line changed, no track closed.
const unchanged = (seen, rows) =>
  Boolean(seen) && !rows.ended.length && transient(seen.text) === transient(radarText({ ...rows, mem: rows.held }));
// The manager has just seen the TF (its start radar, board, status, promote): the next turn gets no radar unless
// something changes. A failure only means the radar comes once more: told on stderr, never in the way.
export function seeTf(project, tf, { host, id }, rows = null) {
  try {
    writeSeen(project, tf, host, id, rows || radarRows(project, tf));
  } catch (error) {
    console.error(`head-context: 레이더 본 것을 남기지 못했습니다: ${error.message}`);
  }
}
// The TF brought in line with its work branches first (syncTracks), a rest that is over ended (missed at that turn's end),
// and what an older core changed put in its history; when that fails, as it is.
function inLine(project, tf) {
  quietly(() => syncTracks(project, { tf: tf.name }));
  const now = allTfs(project).find((t) => t.name === tf.name) || tf;
  if (!H.behind(now) && !current(now).some((m) => restOver(project, m))) return now;
  return (
    quietly(() =>
      withTf(project, (ctx) => {
        const again = ctx.get(tf.name);
        for (const m of again ? current(again) : []) if (restOver(project, m)) endRest(m);
        if (again) ctx.save(again);
        return again;
      }),
    ) || now
  );
}
// Whether the manager's last radar had this line as one to go on with now (its date has come), for whoever else would
// tell it (scripts/todo-due.mjs).
export const dueSeen = (project, tf, m) => {
  const manager = managerIn(project, tf),
    token = seenOf(project, tf, manager?.host, manager?.id)?.mem?.[m.role],
    { due } = trackFacts(project, m).todo || {};
  return Boolean(token && /=\S*[~/]due/.test(token) && due && token.includes(`,${due.slice(5)}`));
};
// The radar a manager gets with its instructions (the start hook, promote): unmarked, and now seen. A radar that
// cannot be read fails the caller (a start hook part tells it in one line); one not marked seen comes once more. After it
// come the two lines of each TF taken in (pairLines): only here, no part of what is compared.
export function startRadar(project, given, who) {
  const tf = askTf(project, inLine(project, given), ASK_TURN);
  const rows = radarRows(project, tf);
  seeTf(project, tf, who, rows);
  return [radarText(rows), ...pairLines(project, tf)].join('\n');
}
// The turn's radar for one conversation: '' unless it manages an open TF whose radar changed since it last saw it;
// then the radar with the changed lines marked (all of it unmarked when it saw none), and it is now seen.
export function radarTurn(project, { host, id }) {
  if (!id || !ID.test(id) || !project || !path.isAbsolute(project)) return '';
  if (!fs.existsSync(path.join(project, '.head', 'tf'))) return '';
  const managed = seatsNow(project, { host, id }).manages;
  if (!managed) return '';
  const tf = askTf(project, inLine(project, managed), ASK_TURN);
  const rows = radarRows(project, tf);
  const seen = seenOf(project, tf, host, id);
  if (unchanged(seen, rows)) return '';
  writeSeen(project, tf, host, id, rows);
  return radarText(rows, seen);
}
// The manager's text: who it is and the manager instructions (instructions/TF_MANAGER.md), whole. The radar
// (startRadar) goes with it, never the status: promote prints both; the start hook puts both in again after a
// compact, /clear or restart. It runs in the manager's own environment (its hook, its shell): a Claude manager whose
// automatic compaction is off is warned here.
export function managerText(project, tf, { pluginRoot = PLUGIN } = {}) {
  const head = `# 관리 TF 관리자\n이 대화는 관리 TF '${tf.title}'(${tf.name})의 관리자다. 현황판: \`${boardFile(project, tf.name)}\` 관리 스크립트: \`node ${path.join(pluginRoot, 'scripts', 'tf.mjs')}\``;
  const warned = managerIn(project, tf)?.host === 'claude' && autoCompactOff() ? `\n${COMPACT_OFF}` : '';
  return `${head}${warned}\n\n${fs.readFileSync(MANAGER_FILE, 'utf8').trim()}`;
}
// Where the manager works, as its connection says: '<work session>/<work branch>' (main: '<session>/메인').
function managerPlace(project, manager) {
  const place = manager?.id ? placeOf(project, manager.host, manager.id) : null;
  return place ? `${place.session}/${place.branch || '메인'}` : null;
}
const COURSE_MISSING =
  "- 브랜치 문서의 '일하는 예상 과정'에서 '과정'이 비어 있다. 일을 시작하기 전에 branch(action: \"create\", branch: 이 브랜치, course: …)로 채운다. 해답이 아니라 일이 어떻게 흘러갈지를 적는다. 어떤 순서로 하고 무엇을 누구에게 맡길지를 평범한 문장으로 적는다. 봐야 할 자료, 아직 모르는 것과 확인할 방법은 input으로 더한다. 채우기 전에는 저장되지 않는다.";
// Where the contract of a member's track stands, for the one who took it: one line, and one more while questions wait. []
// for a track without one.
function contractLines(project, m) {
  const found = contractOf(project, m);
  if (!found) return [];
  const { contract: c, state, text } = found,
    where = { dir: path.join(locations(project).topics, m.session), branch: m.branch };
  if (state.error)
    return [`- 이 트랙의 ${state.error}. 관리자에게 알린다. next를 준 저장은 되지만 마감되지 않는다.`];
  // Of a track subcontracted again after it ended, the one of now is above the old ones; with none, there are old ones only.
  const brief = briefingOf(where),
    said = brief?.now ? (brief.old ? `이번에 받은 설명은 ${tilde(brief.file)}의 맨 앞에 있다. ` : `처음 받은 설명은 ${tilde(brief.file)}에 있다. `) : '',
    call = '근거로 삼은 사용자 말씀 원문, unknown: 아직 모르는 것, exclusions: 하지 않을 것',
    either = '바로 답을 얻지 못한 것은 branch(action: "ask", branch, question, holds)로 남긴다. 둘 가운데 하나를 하기 전에는 저장되지 않는다.';
  const own = () => {
    const blank = state.blanks.length > 0,
      document = c.given.from === 'document',
      oldCourse = readCourse(text).old?.course ? '문서의 과정은 끝난 일의 과정(지금 것이 아님)이라 course도 새로 준다.' : '',
      line = document
        ? `- 이 트랙은 이미 있던 브랜치를 맡은 것이라 여기서 계약을 맺는다. 같은 일을 서로 다르게 이해한 것을 드러내려는 것이다. 문서에 적힌 아웃풋을 맡긴 쪽의 글로 친다. ${said}문서와 기록을 읽고, 모르는 것은 관리자에게 물은 뒤 branch(action: "create", branch, output, words: ${call})로 이 대화가 이해한 것을 낸다. 문서의 아웃풋을 옮기지 말고 이해한 대로 적고, 문서와 다르게 이해한 것이 있으면 그대로 드러낸다. ${oldCourse || '과정은 문서에 있으면 빼도 되고, 바꾸려면 course로 준다.'} ${either}`
        : `- 이 트랙은 계약을 맺고 시작한다. 같은 일을 서로 다르게 이해한 것을 만들기 전에 드러내려는 것이다. ${blank ? '' : '맡긴 쪽은 자기 계약을 따로 적어 두었고, 이 대화가 자기 글을 내면 보인다. '}${said}모르는 것은 관리자에게 묻고 답을 들은 뒤 branch(action: "create", branch, output: 끝나면 나와 있을 것, words: ${call}, course: 어떤 순서로 하고 무엇을 누구에게 맡길지)로 낸다. 설명을 옮기지 말고 이해한 대로 적는다. ${either}`;
    if (!c.existing) return line;
    return [
      line,
      '합의할 때까지는 하던 일도 만들기를 멈추고 읽기와 조사만 한다. 이미 만든 것은 그대로 둔다.',
      document ? '' : oldCourse || '문서에 과정이 있으면 course는 빼도 된다.',
      !document && !blank && readCourse(text).output ? (c.again?.at ? '문서의 아웃풋은 끝난 일의 아웃풋(지금 것이 아님)이고, 맡긴 쪽은 이번 것을 따로 적어 두었다.' : '문서의 아웃풋은 맡기기 전의 것이고, 맡긴 쪽은 다르게 적어 두었다.') : '',
      blank ? `맡긴 쪽은 아직 ${document ? '나머지를' : '자기 글을'} 적지 않았다. 기다리지 않고 먼저 내도 된다.` : '',
    ]
      .filter(Boolean)
      .join(' ');
  };
  const again = () =>
    `- 이 트랙의 계약은 합의되었다가 풀렸다: ${state.why}. 바뀐 부분만 멈추고 나머지는 계속한다. 바뀐 부분에 걸린 일은 하청도 주지 않는다. ${state.turn === 'given' ? '다시 합친 글에 관리자의 답을 기다린다.' : 'merge로 다시 합쳐 관리자에게 알린다.'} 다시 합의하기 전에는 마감되지 않는다.`;
  const merging = () =>
    state.turn === 'given'
      ? '- 합친 계약에 관리자의 답을 기다린다. 답이 없는 것은 합의가 아니다. 읽고 조사하되 만들지 않고, 더 할 것이 없으면 쉰다.'
      : `- 이 트랙의 계약을 이 대화가 합칠 차례다. branch(action: "contract", branch)로 두 글을 읽고 견주어 branch(action: "merge", branch, output, words, unknown, exclusions, differences)로 합친 글을 쓰고 관리자에게 알린다. 다른 곳과 한쪽에만 있던 것은 differences에 짚는다. 합의 전에는 읽고 조사하되 만들지 않는다.`;
  const refused = state.turn === 'taken' && state.last?.answer?.agree === false ? ` 관리자가 합친 글 ${state.last.n}에 아니라고 한 까닭: ${state.last.answer.text}` : '';
  const line =
    state.stage === 'agreed'
      ? '- 이 트랙의 계약은 합의되었다. 아웃풋, 하지 않을 것, 근거로 삼은 사용자 말씀이 바뀌면 branch(action: "merge", …)로 다시 맞추고, 그동안 바뀐 부분만 멈춘다. 과정을 바꾸거나 자료를 더하는 것은 문서를 직접 고친다.'
      : !c.taken
        ? own()
        : state.stage === 'draft'
          ? '- 이 대화의 글은 냈다. 관리자가 자기 글을 적고 알리면 branch(action: "contract", branch)로 두 글을 읽고 합친다. 관리자에게 냈다고 알린다. 그때까지 읽고 조사하되 만들지 않고, 더 할 것이 없으면 쉰다.'
          : `${state.everAgreed ? again() : merging()}${refused}`;
  return [
    line,
    ...(state.open.length
      ? [
          `- 답을 기다리는 물음 ${state.open.length}개: ${state.open.map((q) => `${q.n} (걸린 부분: ${flat(q.holds)})`).join(', ')}. 걸린 부분은 답이 올 때까지 만들지 않는다. 물음이 남아 있으면 마감되지 않는다.`,
        ]
      : []),
  ];
}
// A member's own track: where its work is saved, how it ends and how it rests. A line from before tracks is not closed by
// itself, so it is not told that it is.
function trackText(project, m, script) {
  if (!m.branch)
    return ['- 이 대화는 아직 자기 작업 브랜치가 없다. 맡은 일의 목표로 새 브랜치를 선언한다(branch create). 그러면 관리자의 명단에 적힌다.'];
  const contract = contractOf(project, m)?.state,
    wait = contract && !contract.everAgreed ? ' 이 트랙의 계약이 합의된 뒤에 된다.' : '';
  const at = [
    `- 이 대화의 트랙은 작업 브랜치 '${trackOf(m)}'다. 이 일의 기록은 여기에 저장한다.`,
    ...(contract
      ? contractLines(project, m)
      : courseMissing(path.join(locations(project).topics, m.session), m.branch)
        ? [COURSE_MISSING]
        : []),
    '- 이 트랙은 이 대화가 전담한다. 중간 과정을 알아야 판단할 수 있는 일은 직접 하고, 아웃풋만 알면 되는 일은 맡긴다. 한 번에 돌아오는 일은 이 대화의 인풋이 있어야 하면 포크하고, 없어야 하면(개발, 리뷰, 여럿이 서로 모르게 하는 조사) 새 에이전트에게 위임한다. 어느 쪽이어도 되면 포크한다. Antigravity에서는 포크할 일도 인풋을 글로 적어 새 에이전트에게 맡긴다. 제품 코드는 development 스킬을 따른다.',
    `- 트랙 안에서 단계가 이어지며 그 일만의 맥락이 쌓이는 일이 나오면 하청을 준다. tf-manager 스킬을 읽고 promote로 이 트랙 아래에 관리 TF를 열어 spawn한다. 허락을 기다리지 않고, 어떻게 나눴는지 관리자에게 한 줄로 알린다. 트랙 전체가 한 줄로 이어지면 하청하지 않고 단계마다 포크하거나 위임한다.${wait}`,
    '- 한 단위의 일이 끝나고 목표가 아직이면 next를 주어 저장하고 관리자에게 보고한 뒤 턴을 끝낸다. 관리자는 다음 일이 같은 작업의 연속이면 이 대화로 보내고, 같은 목표의 다른 작업이면 이 트랙에 새 대화를 붙인다. 새 대화는 기록에서 이어받는다. 목표가 다른 일은 이 브랜치에서 하지 않고 새 브랜치로 연다.',
  ];
  if (m.legacy) return at;
  return [
    ...at,
    '- 트랙의 일이 끝나면 할 일을 다 한 뒤 마지막에 마감 저장을 한다(next 없이 recap). 저장하면 명단에서 빠지고, 그 턴이 끝난 뒤 이 대화가 닫힌다. 관리자에게 하는 마지막 보고는 같은 턴에 한다. 저장한 뒤 다른 일을 더 하면 닫히지 않는다.',
    `- To wait for an answer or a date, rest: save with \`next\`; leave a work to-do with the date to look again (\`todo add\` with \`due\`; for an answer, the date to check if none has come); then run \`${script} wait --for <what>\` as a command of its own. When the turn ends this conversation goes to sleep, and the next message wakes it (in an app without sleep it is closed). Waiting for background work is not resting.`,
  ];
}
// What a member is told (the start hook, add, join): its TF and role, its track, that its own work goes on,
// the manager (where it works and its address now) and how to send.
// goesOn: false for one brought back, whose work of before is not to be gone on with unread; so for one still being started.
export function memberText(project, tf, member, { pluginRoot = PLUGIN, goesOn: works = !member.slot } = {}) {
  const manager = managerNow(around(project, tf), tf),
    place = managerPlace(project, manager);
  const script = `node ${path.join(pluginRoot, 'scripts', 'tf.mjs')}`,
    contract = contractOf(project, member)?.state,
    goesOn = works && (!contract || contract.stage === 'agreed') ? ' 하던 일은 그대로 이어 간다.' : '';
  return [
    '# 관리 TF 구성원',
    `이 대화는 관리 TF '${tf.title}'의 구성원이고 맡은 일은 '${member.role}'이다.${goesOn}`,
    ...trackText(project, member, script),
    `- 관리자는 ${place ? `${place}의 대화` : '이 TF의 관리자 대화'}다. 지금 관리자 주소: ${address(manager)} (바뀌었을 수 있으면 \`${script} address 관리자\`로 다시 받는다).`,
    '- 결과·막힘·질문은 관리자에게 보고한다. 주소는 대화 목록의 보낼 곳(uds:…)과 claude:<id> 꼴 둘 다 된다. 보낼 때는 대화 목록의 것을 이 앱의 보내기 도구에 준다(목록에 없으면 위 주소).',
    '- 관리자는 여러 일을 함께 본다. 과정은 스스로 정하고 결과를 바꾸는 것만 올린다. 보고에는 맡은 아웃풋을 쓰고, 다음이 있으면 반드시 덧붙인다: 스스로 정한 것, 확인하지 않은 짐작, 결론을 뒤집을 수 있는 사실, 숫자를 센 방법. 지나온 과정과 시험 수치는 파일 경로로 남긴다.',
    member.adopted
      ? '- 사용자가 정하거나 확인할 것은 급한 것도, 영입 전부터 이 대화에서 여쭙던 것도 모두 관리자에게 보내고 관리자가 사용자에게 올린다. 다른 대화의 말로 시작된 턴은 무엇을 관리자에게 올렸는지만 적고 끝낸다. 사용자에게 먼저 묻거나 질문 창을 띄우지 않고, 답을 기다리며 멈추지 않는다. 사용자가 직접 말하면 바로 답하고, 정한 것은 그대로 따르며 관리자에게 알린다.'
      : '- 사용자는 이 대화가 아니라 관리자 대화에서 모아 보고 정한다. 사용자에게 직접 묻거나 질문 창을 띄우지 않고, 사용자 답을 기다리며 멈추지 않는다.',
    '- 사용자 결정이 필요하면 관리자에게 올리고, 답 없이 할 수 있는 일을 계속한다. 올릴 때는 그동안의 일을 모르는 사용자가 읽고 바로 정할 수 있게 쓴다: 무슨 일이 있었는지, 무엇을 정하면 되는지(선택지와 추천), 답을 기다리는 일과 그동안 계속할 일. 동료에게 말하듯 평범한 문장으로 쓰고, 요점이 여럿이면 불릿 하나에 한 가지씩 적는다. 시험 수치·커밋·파일명·내부 단계 이름은 판단이 달라질 때만 본문에 두고 나머지는 파일 경로로 남긴다.',
    '- 맡은 일을 끝냈거나 답 없이는 더 할 것이 없으면, 그때까지의 결과와 아직 정할 것을 관리자에게 내놓는다. 이것이 이 대화의 결과물이다. 관리자가 답을 전하면 이어 간다.',
  ].join('\n');
}
export const releasedText = (tf) => `관리 TF '${tf.title}'에서 풀렸습니다. 이제 관리자에게 보고하지 않아도 됩니다.`;
// What a conversation let go is told of a contract that was not agreed on; '' for none. Nothing is kept back any more.
export function releasedNote(project, m) {
  const state = contractOf(project, m)?.state;
  if (!state || state.error || state.stage === 'agreed') return '';
  const where = { dir: path.join(locations(project).topics, m.session), branch: m.branch };
  return `합의 전인 계약이 있었습니다(${stageText(state)}, 답을 기다리던 물음 ${state.open.length}개). 이제 합의 없이 저장하고 마감할 수 있습니다. 물음과 합친 글은 브랜치 문서에, 각자 적은 글은 ${tilde(contractFile(where))}에 있습니다: ${tilde(docFile(where.dir, m.branch))}`;
}

// ②-8 the start hook's tf part, as its parts: a member's [notice], then a manager's [instructions, radar] (the radar
// unmarked, and now seen), all three for one that is both, [] outside an open TF. previous: the conversations this one replaced (refs as follow
// takes them, or a function giving them, asked only when this conversation is not in an open TF already). slot: the
// HEAD_CONTEXT_TF_SLOT a spawned conversation starts with (<TF name>/<slot>). text: false leaves out the
// instructions and the notice, radar: false the radar (then nothing is marked seen): a host that puts them in
// as two outputs asks for each.
export function hookParts(project, { host, id, previous = [], slot, pluginRoot = PLUGIN, text = true, radar = true }) {
  if (!id || !ID.test(id)) return [];
  const open = allTfs(project).filter(isOpen);
  if (!open.length) return [];
  const placed = (seats) => Boolean(seats.manages || seats.member || seats.waits),
    seats = seatsOf(open, host, id),
    known = placed(seats);
  const before = known
    ? []
    : (typeof previous === 'function' ? previous() : previous || [])
        .map((entry) => parsePreviousRef(entry, host))
        .filter(Boolean);
  const [slotTf, slotId] = typeof slot === 'string' && slot.includes('/') ? slot.split('/') : [null, null];
  const fillable =
    slotTf && open.some((tf) => tf.name === slotTf && current(tf).some((m) => m.slot === slotId && m.host === host));
  const followable = before.some((old) => placed(seatsOf(open, old.host, old.id)));
  let tfs = open;
  if (fillable || followable || (seats.manages && misnamed(open, seats.manages)))
    tfs = withTf(project, (ctx) => {
      for (const tf of ctx.tfs.filter(isOpen)) {
        if (fillable && tf.name === slotTf) fill(ctx, tf, { slot: slotId, host, id });
        follow(ctx, tf, { host, id, previous: before });
      }
      return ctx.tfs.filter(isOpen);
    });
  const { manages, member } = seatsOf(tfs, host, id);
  return [
    ...(member && text ? [recalling(member.member) ? comingBackText(member.tf) : memberText(project, member.tf, member.member, { pluginRoot })] : []),
    ...(manages && text ? [managerText(project, manages, { pluginRoot })] : []),
    ...(manages && radar ? [startRadar(project, manages, { host, id })] : []),
  ];
}
// Where a conversation started for a track begins: {session, branch} of its line, found by its slot (<TF name>/<slot>)
// or, once a start hook has filled the place, by its id; null when it has no such line. Reads only, so the parts of
// one start that run side by side all get the same answer.
export function slotPlace(project, { host, id, slot }) {
  const [name, key] = typeof slot === 'string' ? slot.split('/') : [];
  if (!key) return null;
  try {
    const tf = allTfs(project).find((t) => t.name === name && isOpen(t));
    const line = tf && seated(tf).find((m) => m.host === host && (m.slot === key || (id && m.id === id)));
    return line?.branch ? { session: line.session, branch: line.branch } : null;
  } catch (error) {
    console.error(`head-context: 관리 TF에서 시작할 자리를 읽지 못했습니다: ${error.message}`);
    return null;
  }
}
// A person's new conversation started on a track that has none becomes its conversation. For a first start only, of a
// conversation with no slot, no conversation before it and no program running it: the caller sees to that. place():
// where it starts ({session, stem}), asked only when an open TF has such a track. Returns whether it took one.
export function attachVacant(project, { host, id, place }) {
  if (!id || !ID.test(id)) return false;
  const empty = (m) => vacant(m) && m.branch && !closingKey(m);
  const free = (tfs) => {
    const { manages, member } = seatsOf(tfs, host, id);
    return !manages && !member && tfs.filter(isOpen).some((tf) => current(tf).some(empty));
  };
  if (!free(allTfs(project))) return false;
  const at = place();
  if (!at) return false;
  return withTf(project, (ctx) => {
    if (!free(ctx.tfs)) return false;
    ctx.by = { who: 'user' };
    for (const tf of ctx.tfs.filter(isOpen)) {
      const line = current(tf).find((m) => empty(m) && m.session === at.session && m.branch === at.stem);
      if (!line) continue;
      sit(line, { host, id });
      ctx.save(tf);
      return true;
    }
    return false;
  });
}
// The same as one text (a host that puts the tf part in as one output): the parts a blank line apart.
export const hookText = (project, o) => hookParts(project, o).join('\n\n');
// What a spawned conversation starts with: its work session and its TF place, which its first start hook fills.
export const memberEnv = (name, slot, session) => ({ HEAD_CONTEXT_SESSION: session, HEAD_CONTEXT_TF_SLOT: `${name}/${slot}` });
// The same as a start file (core/start.mjs): what a starter that learns the conversation's id only once it
// has started it (an engine holding many conversations) writes to .head/state/start/<host>-<id>.json.
export const memberStart = (name, slot, session) => ({ session, tf_slot: `${name}/${slot}` });
// The request a spawn leaves for its starter (state/turn/new-<slot>.json, owner-only).
export function writeRequest(project, slot, request) {
  const file = turnFile(project, `new-${slot}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(request, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  return file;
}
export const requestFile = (project, slot) => turnFile(project, `new-${slot}.json`);
// The lock of the one that closes a line (closing.key).
export const closeBase = (project, key) => turnFile(project, `close-${key}`);
export const PLUGIN_ROOT = PLUGIN;
