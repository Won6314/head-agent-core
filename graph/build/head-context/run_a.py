#!/usr/bin/env python3
"""A-1: head-context를 임시 폴더에서 실제로 실행해 받는 출력 원문을 모은다.

    python3 run_a.py <플러그인 폴더(packages/context)> <결과 json> <판>

호스트(Claude Code·Codex)가 하는 일 — hooks.json의 명령을 그 입력 JSON으로 실행, 도구 서버에
JSON-RPC 한 줄씩 보내기 — 을 이 스크립트가 대신한다. 실행은 모두 /tmp/hc-demo 아래의 임시
HOME·임시 프로젝트에서만 한다(실제 ~/.claude, ~/.codex는 읽지도 쓰지도 않는다).
조작마다 무엇을 실행했나(종류, 명령, 입력), 상태, 받은 출력 원문을 남긴다.
"""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

PKG = Path(sys.argv[1]).resolve()
OUT = Path(sys.argv[2])
VERSION = sys.argv[3]  # 설치 자리 이름(<home>/plugins/cache/<마켓>/<플러그인>/<판>)
ROOT = Path("/tmp/hc-demo")
shutil.rmtree(ROOT, ignore_errors=True)
HOME = ROOT / "user"
PROJ = ROOT / "project"
for p in (HOME / ".claude" / "sessions", HOME / ".codex", PROJ):
    p.mkdir(parents=True, exist_ok=True)
(PROJ / "README.md").write_text("# demo app\n")
# 설치: 두 앱이 플러그인을 두는 자리(<home>/plugins/cache/<마켓>/<플러그인>/<판>)에 복사한다.
SRC = PKG
PKG = HOME / ".claude" / "plugins" / "cache" / "head-agent-core" / "head-context" / VERSION
CPKG = HOME / ".codex" / "plugins" / "cache" / "head-agent-core" / "head-context" / VERSION
APKG = HOME / ".gemini" / "config" / "plugins" / "head-context"  # Antigravity(agy)가 플러그인을 두는 자리(0.9.11~)
APKG_DATA = HOME / ".gemini" / "antigravity-cli" / "plugin_data" / "head-context"  # agy가 주는 PLUGIN_DATA
for dst in (PKG, CPKG, APKG):
    shutil.copytree(SRC, dst)

ENV = {k: v for k, v in os.environ.items() if not k.startswith(("CLAUDE", "ANTHROPIC", "CODEX", "HEAD_CONTEXT"))}
# 0.9.26: Codex 도구 서버는 등록 안 된 대화의 호출에 답하려고 설치 홈(CPKG가 놓인 <home>)으로 `codex app-server`를 띄워
# hooks/list를 읽는다(hosts/codex/trust.mjs). 실제 codex 대신 PATH 맨 앞의 가짜 codex가 답한다(결정적, 실제 앱 안 씀).
# 가짜는 <CODEX_HOME>/fake-hooks.json({mode: answer|error|exit, states: [...]})대로 답하고, 없으면 head-context 훅이
# 없는 홈(빈 임시 홈에서 실제 Codex가 답하는 꼴)으로 답한다. 띄워질 때마다 argv·CODEX_HOME·cwd를 <CODEX_HOME>/fake-app-server.log에 남긴다.
NODE = shutil.which("node")
FAKE_BIN = ROOT / "bin"
FAKE_BIN.mkdir(parents=True, exist_ok=True)
(FAKE_BIN / "codex").write_text(f"""#!{NODE}
const fs = require('node:fs'), path = require('node:path');
const home = process.env.CODEX_HOME || '';
try {{ fs.appendFileSync(path.join(home, 'fake-app-server.log'), JSON.stringify({{ argv: process.argv.slice(2), CODEX_HOME: home, cwd: process.cwd() }}) + '\\n'); }} catch {{}}
if (process.argv[2] !== 'app-server' || process.argv.length > 3) process.exit(4);
let fake = {{ mode: 'answer', states: [] }};
try {{ fake = JSON.parse(fs.readFileSync(path.join(home, 'fake-hooks.json'), 'utf8')); }} catch {{}}
if (fake.mode === 'exit') process.exit(1);
let buffer = '';
process.stdin.on('data', (chunk) => {{
  buffer += chunk;
  for (let at; (at = buffer.indexOf('\\n')) >= 0; ) {{
    const m = JSON.parse(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    if (m.method === 'initialize') console.log(JSON.stringify({{ id: m.id, result: {{ userAgent: 'fake-codex' }} }}));
    else if (m.method === 'hooks/list') {{
      if (fake.mode === 'error') console.log(JSON.stringify({{ id: m.id, error: {{ code: -32601, message: 'unknown method hooks/list' }} }}));
      else {{
        const events = ['session_start', 'user_prompt_submit', 'subagent_start'];
        const hooks = (fake.states || []).map((s, i) => ({{ key: (events[i] || 'hook' + i) + ':0:0', pluginId: 'head-context@head-agent-core', trustStatus: s }}));
        hooks.push({{ key: 'other:0:0', pluginId: 'other@head-agent-core', trustStatus: 'untrusted' }});
        console.log(JSON.stringify({{ id: m.id, result: {{ data: [{{ cwd: m.params?.cwds?.[0] || '/', hooks }}] }} }}));
      }}
    }}
  }}
}});
""")
(FAKE_BIN / "codex").chmod(0o755)
ENV.update(HOME=str(HOME), CLAUDE_CONFIG_DIR=str(HOME / ".claude"), CODEX_HOME=str(HOME / ".codex"),
           CLAUDE_PLUGIN_ROOT=str(PKG), CLAUDE_PROJECT_DIR=str(PROJ), TZ="Asia/Seoul",
           PATH=f"{FAKE_BIN}{os.pathsep}{os.environ.get('PATH', '')}")
runs = []
STATE = {"label": "첫 실행 전"}

C1 = "11111111-1111-4111-8111-111111111111"  # 사람 대화
C2 = "22222222-2222-4222-8222-222222222222"  # /clear 뒤 새 대화
X1 = "019a0000-0000-7000-8000-00000000c0de"  # Codex 대화


def scrub(text):
    return text.replace(str(ROOT), "/tmp/hc-demo")


def record(kind, what, inp, out, err="", code=0):
    runs.append({"n": len(runs) + 1, "상태": STATE["label"], "종류": kind, "실행": what,
                 "입력": inp, "출력": scrub(out), "stderr": scrub(err), "종료": code})


def hook(script, args, payload, what, env=None, node="node"):
    root = CPKG if script.startswith("codex") else PKG
    cmd = [node, str(root / "scripts" / script), *args]
    p = subprocess.run(cmd, input=json.dumps(payload), capture_output=True, text=True, env={**ENV, "CLAUDE_PLUGIN_ROOT": str(root), **(env or {})}, cwd=PROJ)
    out = p.stdout
    try:
        j = json.loads(out.strip().splitlines()[-1]) if out.strip() else None
        ac = j and (j.get("hookSpecificOutput") or {}).get("additionalContext")
        if ac is not None:
            out = ac
    except Exception:
        pass
    record("hook", what, {"명령": f"{script} {' '.join(args)}".strip(), "입력": payload, **({"node": node} if node != "node" else {}),
                          **({"env": {k: scrub(v) for k, v in env.items()}} if env else {})}, out, p.stderr, p.returncode)
    return out


class Server:
    def __init__(self, script, env=None, cwd=PROJ, node="node", root=None):
        root = root or (CPKG if script.startswith("codex") else APKG if script.startswith("antigravity") else PKG)
        agy_env = {"PLUGIN_ROOT": str(APKG), "PLUGIN_DATA": str(APKG_DATA)} if script.startswith("antigravity") else {}
        self.p = subprocess.Popen([node, str(root / "scripts" / script)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, text=True, env={**ENV, **agy_env, **(env or {})}, cwd=cwd)
        self.n = 0
        self.script = script if node == "node" else f"{script} (node {node})"

    def rpc(self, method, params=None):
        self.n += 1
        self.p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params or {}}) + "\n")
        self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())

    def init(self, what):
        r = self.rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "demo", "version": "0"}})
        record("mcp", what, {"서버": self.script, "method": "initialize"}, r["result"].get("instructions", ""))
        r = self.rpc("tools/list")
        tools = r["result"]["tools"]
        record("mcp", what + " · 도구 목록", {"서버": self.script, "method": "tools/list"},
               "\n\n".join(f"## {t['name']}\n{t['description']}\n인자: {', '.join(t['inputSchema']['properties'])}" for t in tools))

    def call(self, name, args, what, meta=None):
        params = {"name": name, "arguments": args}
        if meta:
            params["_meta"] = meta
        r = self.rpc("tools/call", params)
        res = r.get("result") or {}
        text = "\n".join(c.get("text", "") for c in res.get("content", [])) or json.dumps(r.get("error"), ensure_ascii=False)
        record("mcp tool", what, {"서버": self.script, "tool": name, "인자": {k: v for k, v in args.items()}, **({"_meta": meta} if meta else {})},
               ("[오류] " if res.get("isError") else "") + text)
        return text

    def close(self):
        self.p.stdin.close()
        self.p.wait(timeout=10)


def claude_start(source, conv, parts=("core 1 2", "core 2 2", "session", "context", "recent"), transcript=None, extra=None):
    out = {}
    for part in parts:
        payload = {"hook_event_name": "SessionStart", "session_id": conv, "cwd": str(PROJ), "source": source,
                   "transcript_path": transcript or str(HOME / ".claude" / "projects" / "demo" / f"{conv}.jsonl"), **(extra or {})}
        out[part] = hook("hook.mjs", part.split(), payload, f"Claude SessionStart({source}) · {part}")
    return out


# ---------------------------------------------------------------- 1. 첫 실행
claude_start("startup", C1)
s = Server("mcp.mjs")
s.init("Claude 도구 서버 시작")
s.call("list", {"conversation_id": C1}, "작업 세션 목록(없음)")
s.call("load", {"name": "demo", "conversation_id": C1}, "없는 작업 세션 불러오기")
s.call("create", {"name": "demo", "conversation_id": C1}, "context 없이 만들기")
s.call("setup", {"action": "setup"}, "초기설정")
STATE["label"] = "초기설정 뒤, 작업 세션 없음"
s.call("setup", {"action": "survey_done"}, "프로젝트 조사 끝남 기록")
s.call("setup", {"action": "never_ask"}, "never_ask에 step 없음")

# ---------------------------------------------------------------- 2. 작업 세션·작업 브랜치·저장
s.call("create", {"name": "demo", "context": "# demo\n\n데모 앱의 로그인 화면을 고친다.\n\n## 범위\n\n- 로그인 화면만", "conversation_id": C1}, "작업 세션 만들기")
STATE["label"] = "작업 세션 demo 메인에 연결"
s.call("save", {"summary": "로그인 화면 문제 정리", "history": "로그인 버튼이 두 번 눌린다. 근거: [메모](work/2026-11/2026-11-04-login.md)", "conversation_id": C1}, "메인에 저장")
s.call("branch", {"action": "create", "branch": "login-fix", "conversation_id": C1}, "작업 브랜치 열기")
STATE["label"] = "작업 브랜치 login-fix"
s.call("save", {"summary": "버튼 중복 클릭 막기 방향 정함", "history": "버튼을 누르면 요청이 끝날 때까지 막는다.", "next": "구현하고 시험", "conversation_id": C1}, "작업 브랜치에 저장(다음 있음)")
s.call("save", {"summary": "구현 끝", "history": "막기 구현, 시험 통과.", "conversation_id": C1}, "다음·정리 없이 저장")
s.call("save", {"summary": "구현", "history": "x", "next": "a", "recap": "b", "conversation_id": C1}, "다음과 정리를 함께")
s.call("todo", {"action": "add", "text": "로그인 오류 문구 다듬기 — 사용자: \"문구는 나중에\"", "due": "2026-11-10", "conversation_id": C1}, "할 일 더하기")
s.call("todo", {"action": "list", "conversation_id": C1}, "할 일 목록")
s.call("branch", {"action": "create", "branch": "copy-tone", "conversation_id": C1}, "두 번째 작업 브랜치 열기")
STATE["label"] = "작업 브랜치 copy-tone"
s.call("branch", {"action": "abandon", "branch": "copy-tone", "conversation_id": C1}, "이유 없이 중단")
s.call("branch", {"action": "abandon", "branch": "copy-tone", "reason": "사용자가 문구 작업을 미룸", "conversation_id": C1}, "작업 브랜치 중단")
s.call("branch", {"action": "attach", "branch": "login-fix", "conversation_id": C1}, "작업 브랜치 이어 가기")
STATE["label"] = "작업 브랜치 login-fix"
s.call("read", {"action": "map", "conversation_id": C1}, "흐름 지도")
s.call("read", {"action": "recent", "conversation_id": C1}, "최근 본문")
s.call("read", {"action": "overview", "conversation_id": C1}, "둘러보기")
s.call("read", {"action": "find", "query": "버튼", "conversation_id": C1}, "본문 찾기")
s.call("read", {"action": "files", "branch": "main", "conversation_id": C1}, "기록이 가리킨 파일(branch=main)")
(PROJ / ".head" / "sessions" / "demo" / "work" / "2026-11").mkdir(parents=True, exist_ok=True)
(PROJ / ".head" / "sessions" / "demo" / "work" / "2026-11" / "2026-11-04-login.md").write_text("# 로그인 메모\n\n원인은 `src/login.js`의 클릭 처리.\n")
s.call("read", {"action": "files", "branch": "login-fix", "conversation_id": C1}, "기록이 가리킨 파일(branch=login-fix)")
s.call("read", {"action": "find", "file": "work/2026-11/2026-11-04-login.md", "conversation_id": C1}, "파일을 가리킨 기록")
s.call("conversations", {"conversation_id": C1}, "살아 있는 대화 목록")
s.call("save", {"summary": "구현 끝", "history": "막기 구현, 시험 통과.", "recap": "버튼 중복 클릭을 막는 방향을 정하고 구현했다.", "conversation_id": C1}, "정리와 함께 저장(작업 브랜치 닫힘)")
STATE["label"] = "login-fix 닫힘, 메인"
s.call("todo", {"action": "done", "match": "문구", "conversation_id": C1}, "할 일 끝냄")
s.call("read", {"action": "entry", "id": "zzzzz", "conversation_id": C1}, "없는 기록 읽기")
s.call("load", {"name": "demo", "conversation_id": C1}, "작업 세션 불러오기")
s.call("nope", {}, "없는 도구")
s.call("read", {"action": "map", "limit": -1, "conversation_id": C1}, "잘못된 인자")

# ---------------------------------------------------------------- 3. 대화 안 작업(포크·하위 에이전트)
hook("hook.mjs", [], {"hook_event_name": "PreToolUse", "session_id": C1, "agent_id": "agent-1", "cwd": str(PROJ),
                       "tool_name": "mcp__plugin_head-context_session__save", "tool_input": {"summary": "s", "history": "h"}}, "Claude PreToolUse(대화 안 작업의 save)")
hook("hook.mjs", [], {"hook_event_name": "PreToolUse", "session_id": C1, "cwd": str(PROJ),
                       "tool_name": "mcp__plugin_head-context_session__load", "tool_input": {"name": "demo"}}, "Claude PreToolUse(대화의 load)")
hook("hook.mjs", [], {"hook_event_name": "SubagentStart", "session_id": C1, "agent_id": "agent-1", "cwd": str(PROJ)}, "Claude SubagentStart")
s.call("save", {"summary": "s", "history": "h", "conversation_id": C1, "agent_id": "agent-1"}, "대화 안 작업의 저장")
s.call("read", {"action": "map", "conversation_id": C1, "agent_id": "agent-1"}, "대화 안 작업의 읽기")
s.close()
p = Server("mcp.mjs", env={"CLAUDE_CODE_ENTRYPOINT": "sdk-cli"})
p.rpc("initialize", {"protocolVersion": "2025-06-18"})
p.call("todo", {"action": "add", "text": "x", "conversation_id": "33333333-3333-4333-8333-333333333333"}, "claude -p 대화의 할 일 더하기")
p.close()

# ---------------------------------------------------------------- 4. 다시 시작·압축·/clear
STATE["label"] = "초기설정 뒤, demo 메인에 연결된 대화"
claude_start("startup", C1, parts=("core 1 2", "core 2 2", "session", "context", "recent"))
hook("hook.mjs", [], {"hook_event_name": "PreCompact", "session_id": C1, "cwd": str(PROJ), "trigger": "auto"}, "Claude PreCompact")
tr = HOME / ".claude" / "projects" / "demo" / f"{C1}.jsonl"
tr.parent.mkdir(parents=True, exist_ok=True)
lines = []
for i, (u, a) in enumerate([("로그인 버튼이 두 번 눌려", "요청이 끝날 때까지 버튼을 막겠습니다."), ("그렇게 해", "구현했고 시험이 통과했습니다.")]):
    lines.append({"type": "user", "sessionId": C1, "timestamp": f"2026-11-04T01:0{i}:00Z", "message": {"role": "user", "content": u}})
    lines.append({"type": "assistant", "sessionId": C1, "timestamp": f"2026-11-04T01:0{i}:30Z", "message": {"role": "assistant", "content": [{"type": "text", "text": a}]}})
tr.write_text("\n".join(json.dumps(l, ensure_ascii=False) for l in lines) + "\n")
claude_start("compact", C1, parts=("core 1 2", "session", "context", "recent"), transcript=str(tr))
claude_start("resume", C1, parts=("core 1 2", "session", "context", "recent"), transcript=str(tr))
claude_start("clear", C2, parts=("session", "context", "recent"), transcript=str(tr.parent / f"{C2}.jsonl"))

# ---------------------------------------------------------------- 5. 깨진 기록
STATE["label"] = "대화 연결 파일이 깨짐"
conn = PROJ / ".head" / "state" / "conversations" / f"claude-{C1}.json"
if conn.exists():
    conn.write_text("{broken")
claude_start("startup", C1, parts=("session",))
STATE["label"] = ".head/config.json이 깨짐"
cfg = PROJ / ".head" / "config.json"
saved = cfg.read_text() if cfg.exists() else None
cfg.write_text("{broken")
claude_start("startup", C1, parts=("session",))
if saved is not None:
    cfg.write_text(saved)

# ---------------------------------------------------------------- 6. Codex
STATE["label"] = "Codex 대화, 초기설정 뒤"
cx = {"hook_event_name": "SessionStart", "session_id": X1, "cwd": str(PROJ), "source": "startup", "transcript_path": str(HOME / ".codex" / "sessions" / f"{X1}.jsonl")}
for part in ("core", "instructions", "session", "context"):
    hook("codex-hook.mjs", [part], cx, f"Codex SessionStart(startup) · {part}")
X2 = "019a0000-0000-7000-8000-0000000000ff"
hook("codex-hook.mjs", ["session"], {**cx, "session_id": X2}, "Codex SessionStart(startup) · session (두 번째 Codex 대화)")
c = Server("codex-mcp.mjs", cwd=CPKG)
c.init("Codex 도구 서버 시작")
c.call("load", {"name": "demo"}, "Codex 대화가 작업 세션 불러오기", meta={"threadId": X1, "sessionId": X1})
c.call("conversations", {}, "Codex에서 대화 목록", meta={"threadId": X1, "sessionId": X1})
c.call("send", {"threadId": f"codex:{X2}", "prompt": "로그인 고친 것 봐 줘"}, "Codex send(다른 Codex 대화)", meta={"threadId": X1, "sessionId": X1})
c.call("send", {"threadId": f"claude:{C1}", "prompt": "안녕"}, "Codex send(Claude 대화, 실행 중 아님)", meta={"threadId": X1, "sessionId": X1})
c.call("send", {"threadId": f"codex:{X1}", "prompt": "안녕"}, "Codex send(자기 자신)", meta={"threadId": X1, "sessionId": X1})
c.call("save", {"summary": "s", "history": "h"}, "Codex 하위 에이전트의 저장", meta={"threadId": "019a0000-0000-7000-8000-0000000000aa", "sessionId": X1})
c.call("list", {}, "등록 안 된 대화의 도구 호출", meta={"threadId": "019a0000-0000-7000-8000-0000000000bb", "sessionId": "019a0000-0000-7000-8000-0000000000bb"})
c.close()
hook("codex-hook.mjs", ["inbox"], {"hook_event_name": "UserPromptSubmit", "session_id": X2, "cwd": str(PROJ), "prompt": "계속"}, "Codex UserPromptSubmit · inbox (메시지가 기다리던 대화)")
hook("codex-hook.mjs", ["inbox"], {"hook_event_name": "UserPromptSubmit", "session_id": X1, "cwd": str(PROJ), "prompt": "계속"}, "Codex UserPromptSubmit · inbox (빈 편지함)")
hook("codex-hook.mjs", ["subagent"], {"hook_event_name": "SubagentStart", "session_id": X1, "agent_id": "a", "cwd": str(PROJ)}, "Codex SubagentStart · subagent")

# ---------------------------------------------------------------- 7. CLI
def cli(args, what, stdin=None):
    p = subprocess.run(["node", str(PKG / "scripts" / args[0]), *args[1:]], input=stdin, capture_output=True, text=True, env={**ENV, "CLAUDE_PLUGIN_ROOT": str(PKG)}, cwd=PROJ)
    record("CLI", what, {"명령": " ".join(["node scripts/" + args[0], *[scrub(a) for a in args[1:]]]), **({"stdin": stdin} if stdin else {})},
           p.stdout, p.stderr, p.returncode)


STATE["label"] = "초기설정 뒤, demo 작업 세션 있음"
cli(["map.mjs", str(PROJ), "demo", "30"], "흐름 지도 CLI")
cli(["migrate-0.7.mjs", str(PROJ)], "0.7 정리 미리 보기")
cli(["migrate-0.7.mjs"], "0.7 정리, 경로 없음")
cli(["report.mjs", str(PROJ), C1, "task-1", "demo-task", "start"], "하위 작업 보고")
cli(["relay.mjs", str(PROJ), "codex:019a0000-0000-7000-8000-00000000dead", f"claude:{C1}"], "Claude → Codex 중계(없는 대화)", stdin="안녕")
cli(["relay.mjs", str(PROJ), f"codex:{X2}", f"claude:{C1}"], "Claude → Codex 중계(이 프로젝트의 Codex 대화)", stdin="Claude에서 보냄")

# ---------------------------------------------------------------- 8. 같은 출력을 내는 다른 기능(검수 review-2 N1)
STATE["label"] = "대화 안 작업(agent_id)의 쓰기 — 다른 쓰기 도구"
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
for name, args in (("load", {"name": "demo"}), ("create", {"name": "demo2", "context": "# demo2\n\n시험."}),
                   ("branch", {"action": "create", "branch": "x1"}), ("setup", {"action": "setup"}),
                   ("todo", {"action": "done", "match": "문구"})):
    s.call(name, {**args, **({} if name == "setup" else {"conversation_id": C1}), "agent_id": "agent-1"} if name != "setup" else {**args},
           f"대화 안 작업의 {name}" if name != "setup" else "setup(대화 안 작업 표시 없음, 이미 초기설정됨)")
s.close()
p2 = Server("mcp.mjs", env={"CLAUDE_CODE_ENTRYPOINT": "sdk-cli"})
p2.rpc("initialize", {"protocolVersion": "2025-06-18"})
p2.call("setup", {"action": "setup"}, "claude -p 대화의 setup")
p2.close()
STATE["label"] = "Codex: 등록 안 된 대화의 도구 호출 — 모든 도구"
c = Server("codex-mcp.mjs", cwd=CPKG)
c.rpc("initialize", {"protocolVersion": "2025-06-18"})
XU = "019a0000-0000-7000-8000-0000000000cc"
for name, args in (("load", {"name": "demo"}), ("create", {"name": "d3", "context": "x"}), ("save", {"summary": "s", "history": "h"}),
                   ("branch", {"action": "create", "branch": "b"}), ("read", {"action": "map"}), ("todo", {"action": "list"}),
                   ("conversations", {}), ("setup", {"action": "setup"}), ("send", {"threadId": f"codex:{X1}", "prompt": "x"})):
    c.call(name, args, f"등록 안 된 대화의 {name}", meta={"threadId": XU, "sessionId": XU})
c.close()

# ---------------------------------------------------------------- 9. 작업 브랜치·할 일이 있는 대화의 시작(작업 맥락 전체)
STATE["label"] = "작업 브랜치 ctx-1에 연결, 열린 할 일 있음"
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.call("branch", {"action": "create", "branch": "ctx-1", "conversation_id": C1}, "연결 안 된 대화의 작업 브랜치 열기")
s.call("load", {"name": "demo", "conversation_id": C1}, "작업 세션 다시 불러오기")
s.call("branch", {"action": "create", "branch": "ctx-1", "conversation_id": C1}, "작업 브랜치 열기(시작 맥락 시험용)")
s.call("save", {"summary": "맥락 시험", "history": "시작 때 작업 맥락 확인용 기록.", "next": "다음 확인", "conversation_id": C1}, "작업 브랜치에 저장(시작 맥락 시험용)")
s.call("todo", {"action": "add", "text": "맥락 시험용 할 일", "due": "2026-11-05", "conversation_id": C1}, "할 일 더하기(시작 맥락 시험용)")
s.close()
claude_start("startup", C1, parts=("session", "context"))
hook("codex-hook.mjs", ["context"], {"hook_event_name": "SessionStart", "session_id": X1, "cwd": str(PROJ), "source": "startup"}, "Codex SessionStart(startup) · context (연결된 대화)")
hook("codex-hook.mjs", ["session"], {"hook_event_name": "SessionStart", "session_id": X1, "cwd": str(PROJ), "source": "startup"}, "Codex SessionStart(startup) · session (연결된 대화)")
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.call("load", {"name": "demo", "branch": "ctx-1", "conversation_id": C1}, "열린 작업 브랜치·할 일이 있는 작업 세션 불러오기")
s.close()

# ---------------------------------------------------------------- 10. 0.9.6~0.9.10에서 바뀐 출력
STATE["label"] = "작업 브랜치 ctx-1 — 참조파일·이름·짧은 ID"
(HOME / "notes").mkdir(parents=True, exist_ok=True)
(HOME / "notes" / "login-plan.md").write_text("# 로그인 계획\n")
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.call("save", {"summary": "참조파일 시험", "history": "계획은 참조파일에 있다.", "next": "다음 확인",
                "files": [str(HOME / "notes" / "login-plan.md"), "work/2026-11/2026-11-04-login.md", "nope/missing.md"],
                "conversation_id": C1}, "참조파일(files)과 함께 저장")
s.call("save", {"summary": "s", "history": "h", "next": "n", "files": "notes/login-plan.md", "conversation_id": C1}, "files에 목록이 아닌 값")
s.call("read", {"action": "find", "file": str(HOME / "notes" / "login-plan.md"), "conversation_id": C1}, "참조파일을 가리킨 기록")
s.call("read", {"action": "files", "branch": "ctx-1", "conversation_id": C1}, "기록이 가리킨 파일(참조파일 포함)")
s.call("branch", {"action": "create", "branch": "2026-11", "conversation_id": C1}, "달 꼴 이름으로 작업 브랜치 열기")
s.call("read", {"action": "entry", "id": "ab1", "name": "demo", "conversation_id": C1}, "짧은 ID가 너무 짧음")
s.call("setup", {"action": "setup"}, "이미 초기설정된 프로젝트에서 다시 초기설정")
s.close()

STATE["label"] = "작업 맥락이 9,000자를 넘음(열린 작업 브랜치 36·할 일 14)"
C3 = "44444444-4444-4444-8444-444444444444"
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.call("load", {"name": "demo", "conversation_id": C3}, "다른 대화가 작업 세션 불러오기")
for i in range(1, 36):
    s.rpc("tools/call", {"name": "branch", "arguments": {"action": "create", "branch": f"task-{i:02d}", "parent": "main", "conversation_id": C3}})
    s.rpc("tools/call", {"name": "save", "arguments": {"summary": f"일 {i:02d}: 로그인 화면의 오류 문구와 버튼 상태를 정리한 결과를 남긴다 " + "가나다라마바사 " * 6,
                                                         "history": "본문", "next": f"일 {i:02d}의 다음: 사용자에게 문구 후보 셋을 보이고 고르게 한다 " + "아자차카타파하 " * 6,
                                                         "conversation_id": C3}})
for i in range(1, 15):
    s.rpc("tools/call", {"name": "todo", "arguments": {"action": "add", "text": f"할 일 {i:02d}: 로그인 오류 문구 후보를 다시 보고 사용자와 정한다 " + "가나다라 " * 20,
                                                       **({"due": "2026-11-06"} if i <= 5 else {}), "conversation_id": C3}})
s.close()
r = claude_start("startup", C1, parts=("session", "context"))
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
full = s.call("load", {"name": "demo", "branch": "ctx-1", "conversation_id": C1}, "같은 자리를 load로 불러오기(줄이지 않은 작업 맥락)")
s.close()
record("측정", "작업 맥락 글자 수", {"무엇": "바로 앞 SessionStart의 session·context 출력과 load 결과의 글자 수"},
       f"시작 훅 session {len(r['session'])}자, context {len(r['context'])}자(상한 9,000자) · load 결과 {len(full)}자(줄이지 않음)\n"
       f"시작 훅 context의 열린 작업 브랜치 줄 {r['context'].count(chr(10) + '- task-') + r['context'].count(chr(10) + '- ctx-1')}개, "
       f"'## 흐름' 절 {'있음' if '## 흐름' in r['context'] else '없음'}, 끝 줄: {r['context'].rstrip().splitlines()[-1][:120]}")

STATE["label"] = "Codex 대화 정보(presence)가 깨짐"
pres = PROJ / ".head" / "state" / "presence" / f"codex-{X1}.json"
pres.parent.mkdir(parents=True, exist_ok=True)
pres.write_text("{broken")
hook("codex-hook.mjs", ["inbox"], {"hook_event_name": "UserPromptSubmit", "session_id": X1, "cwd": str(PROJ), "prompt": "계속"}, "Codex UserPromptSubmit · inbox (presence가 깨진 대화의 다음 입력)")
try:
    pj = json.loads(pres.read_text())
    got = "JSON으로 읽힘: " + json.dumps({k: pj[k] for k in sorted(pj) if k in ("host", "thread_id", "cwd", "mode")}, ensure_ascii=False)
except Exception as e:
    got = f"여전히 읽히지 않음: {e}"
record("측정", "입력 뒤 presence 파일", {"파일": ".head/state/presence/codex-<X1>.json", "전": "{broken"}, scrub(got))
pres.unlink()
hook("codex-hook.mjs", ["inbox"], {"hook_event_name": "UserPromptSubmit", "session_id": X1, "cwd": str(PROJ), "prompt": "계속"}, "Codex UserPromptSubmit · inbox (presence가 없는 대화의 다음 입력)")
record("측정", "입력 뒤 presence 파일(없던 것)", {"파일": ".head/state/presence/codex-<X1>.json", "전": "없음"},
       "새로 써짐" if pres.exists() else "써지지 않음")

OLD = shutil.which("node", path="/usr/bin")
STATE["label"] = f"node:sqlite가 없는 Node({subprocess.run([OLD, '--version'], capture_output=True, text=True).stdout.strip()})"
o = Server("mcp.mjs", node=OLD)
o.init("옛 Node로 Claude 도구 서버 시작")
o.call("list", {"conversation_id": C1}, "옛 Node에서 도구 호출")
o.close()
o = Server("codex-mcp.mjs", cwd=CPKG, node=OLD)
o.rpc("initialize", {"protocolVersion": "2025-06-18"})
o.call("list", {}, "옛 Node에서 Codex 도구 호출", meta={"threadId": X1, "sessionId": X1})
o.close()
for part in ("core 1 2", "session", "context", "recent"):
    payload = {"hook_event_name": "SessionStart", "session_id": C1, "cwd": str(PROJ), "source": "compact", "transcript_path": str(tr)}
    hook("hook.mjs", part.split(), payload, f"옛 Node · Claude SessionStart(compact) · {part}", node=OLD)
hook("hook.mjs", [], {"hook_event_name": "PreCompact", "session_id": C1, "cwd": str(PROJ), "trigger": "auto"}, "옛 Node · Claude PreCompact", node=OLD)
for part in ("session", "context"):
    hook("codex-hook.mjs", [part], {"hook_event_name": "SessionStart", "session_id": X1, "cwd": str(PROJ), "source": "startup"}, f"옛 Node · Codex SessionStart(startup) · {part}", node=OLD)

# ---------------------------------------------------------------- 11. 검수(11-15)가 짚은 출력
STATE["label"] = f"node:sqlite가 없는 Node — 나머지 도구(검수 M1)"
o = Server("mcp.mjs", node=OLD)
o.rpc("initialize", {"protocolVersion": "2025-06-18"})
for name, args in (("load", {"name": "demo"}), ("create", {"name": "d9", "context": "x"}), ("save", {"summary": "s", "history": "h"}),
                   ("branch", {"action": "create", "branch": "b9"}), ("read", {"action": "map"}), ("todo", {"action": "list"}),
                   ("conversations", {}), ("setup", {"action": "setup"})):
    o.call(name, {**args, **({} if name == "setup" else {"conversation_id": C1})}, f"옛 Node에서 {name}")
o.close()
o = Server("codex-mcp.mjs", cwd=CPKG, node=OLD)
o.rpc("initialize", {"protocolVersion": "2025-06-18"})
o.call("send", {"threadId": f"codex:{X2}", "prompt": "x"}, "옛 Node에서 Codex send", meta={"threadId": X1, "sessionId": X1})
o.close()

STATE["label"] = "작업 브랜치 ctx-1 — save가 거절하는 본문·files, 폴더 참조(검수 M4)"
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.call("save", {"summary": "s", "history": "계획\n요약: 본문에 넣은 예약 줄", "next": "n", "conversation_id": C1}, "본문에 예약 줄")
s.call("save", {"summary": "s", "history": "h", "next": "n", "files": ["notes/a`b.md"], "conversation_id": C1}, "files 경로에 백틱")
s.call("save", {"summary": "폴더 참조", "history": "노트 폴더를 참조로 둔다.", "next": "n", "files": [str(HOME / "notes")], "conversation_id": C1}, "files에 폴더")
s.close()

STATE["label"] = "색인 잠금을 다른 프로세스가 쥐고 있음(검수 L2)"
lockdir = PROJ / ".head" / "index-v5.sqlite.lock"
lockdir.mkdir()
(lockdir / "owner").write_text(str(os.getpid()))  # 살아 있는 프로세스(이 스크립트)가 쥔 잠금
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.call("read", {"action": "map", "name": "demo", "conversation_id": C3}, "잠금을 얻지 못함(10초 기다린 뒤)")
s.close()
shutil.rmtree(lockdir)

STATE["label"] = "Codex 대화가 작업 브랜치 ctx-1에 연결(검수 L5)"
c = Server("codex-mcp.mjs", cwd=CPKG)
c.rpc("initialize", {"protocolVersion": "2025-06-18"})
c.call("load", {"name": "demo", "branch": "ctx-1"}, "Codex 대화가 작업 브랜치 불러오기", meta={"threadId": X1, "sessionId": X1})
c.close()
hook("codex-hook.mjs", ["context"], {"hook_event_name": "SessionStart", "session_id": X1, "cwd": str(PROJ), "source": "startup"}, "Codex SessionStart(startup) · context (작업 브랜치에 연결된 대화)")


STATE["label"] = "대화 연결 파일이 깨진 뒤 도구 호출·Codex 훅(검수 L5)"
for name in (f"claude-{C1}.json", f"codex-{X1}.json"):
    f = PROJ / ".head" / "state" / "conversations" / name
    if f.exists():
        f.write_text("{broken")
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.call("read", {"action": "map", "conversation_id": C1}, "연결 파일이 깨진 대화의 도구 호출")
s.close()
hook("codex-hook.mjs", ["session"], {"hook_event_name": "SessionStart", "session_id": X1, "cwd": str(PROJ), "source": "startup"}, "Codex SessionStart(startup) · session (연결 파일이 깨짐)")

# ---------------------------------------------------------------- 12. Antigravity(0.9.11~0.9.15, 그래프 패치 2.8 A1~A13·5.6 A14~A26)
# agy 없이 훅(scripts/antigravity-hook.mjs)과 도구 서버(scripts/antigravity-mcp.mjs)를 agy가 주는 꼴의 입력으로 직접 부른다.
# 훅 입력은 camelCase, 출력은 injectSteps(시스템 메시지마다 하나)다. 출력 원문은 시스템 메시지들을 빈 줄 하나로 잇는다.
def agy(payload, what, node="node", env=None):
    cmd = [node, str(APKG / "scripts" / "antigravity-hook.mjs")]
    p = subprocess.run(cmd, input=json.dumps(payload), capture_output=True, text=True,
                       env={**ENV, "PLUGIN_ROOT": str(APKG), "PLUGIN_DATA": str(APKG_DATA), **(env or {})}, cwd=payload.get("cwd", str(PROJ)))
    out = p.stdout
    try:
        j = json.loads(out.strip().splitlines()[-1]) if out.strip() else None
        if j and "injectSteps" in j:
            out = "\n\n".join(x["systemMessage"]["systemMessage"] for x in j["injectSteps"])
    except Exception:
        pass
    record("hook", what, {"명령": "antigravity-hook.mjs", "입력": {k: scrub(v) if isinstance(v, str) else v for k, v in payload.items()},
                          **({"node": node} if node != "node" else {}), **({"env": env} if env else {})}, out, p.stderr, p.returncode)
    return out


AFRESH = ROOT / "agy-fresh"  # 초기설정 전 프로젝트
AFRESH.mkdir(parents=True, exist_ok=True)
BRAIN = HOME / ".gemini" / "antigravity-cli" / "brain"
def gid(n):
    return f"aaaaaaaa-0000-4000-8000-{n:012d}"
def sid(n):
    return f"bbbbbbbb-0000-4000-8000-{n:012d}"
def conv_dir(cid):
    d = BRAIN / cid
    (d / ".system_generated" / "logs").mkdir(parents=True, exist_ok=True)
    return d
def agy_in(cid, event, project=PROJ, **kw):
    d = conv_dir(cid)
    base = {"artifactDirectoryPath": str(d), "conversationId": cid, "cwd": str(project), "hookEventName": event,
            "lastUserInput": "", "modelName": "gemini-4-neon-low",
            "transcriptPath": str(d / ".system_generated" / "logs" / "transcript_full.jsonl"), "workspacePaths": [str(project)]}
    if event == "PreInvocation":
        base.update(initialNumSteps=1, invocationNum=1)
    base.update(kw)
    return base
def parent_message(cid, sender, title="Message from Parent Agent", name="m-parent.json", ts="2026-11-23T04:41:06.000000000Z"):
    folder = conv_dir(cid) / ".system_generated" / "messages"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_text(json.dumps({"id": name[:-5], "recipient": cid, "sender": sender, "priority": "MESSAGE_PRIORITY_HIGH",
                                           "timestamp": ts, "renderDetails": {"messageTitle": title}, "content": "Do this task"}))
TROWS = {}
def trow(cid, type_, content, source="SYSTEM", extra=None):
    rows = TROWS.setdefault(cid, [])
    rows.append({"step_index": len(rows), "type": type_, "content": content, "source": source, "status": "DONE",
                 "created_at": f"2026-11-23T01:{len(rows):02d}:00Z"})
    if extra is not None:
        rows[-1].update(extra)
    f = conv_dir(cid) / ".system_generated" / "logs" / "transcript_full.jsonl"
    f.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n")
def exchange(cid, user, model):
    trow(cid, "USER_INPUT", f"<USER_REQUEST>\n{user}\n</USER_REQUEST>", "USER_EXPLICIT")
    trow(cid, "PLANNER_RESPONSE", model, "MODEL")
def birth(pid):
    stat = Path(f"/proc/{pid}/stat").read_text()
    return stat[stat.rindex(")") + 2:].split(" ")[19]
STATE_DIR = PROJ / ".head" / "state"
def presence_of(cid, project=PROJ):
    return project / ".head" / "state" / "presence" / f"antigravity-{cid}.json"
def registered(cid):
    f = APKG_DATA / "conversations" / f"{cid}.json"
    return json.loads(f.read_text()) if f.exists() else None
def measure(what, inp, out):
    record("측정", what, inp, scrub(out))

G1, G2, G3, G4, G5, G6, G7, G8 = (gid(i) for i in range(1, 9))
STATE["label"] = "Antigravity 대화, 초기설정 전 프로젝트"
agy(agy_in(G1, "SessionStart", AFRESH, lastUserInput="안녕"), "Antigravity SessionStart (초기설정 전, 사람 대화)")             # A1
STATE["label"] = "Antigravity 대화, 초기설정 뒤 demo 프로젝트"
agy(agy_in(G2, "SessionStart", lastUserInput="로그인 화면 보자"), "Antigravity SessionStart (연결 안 됨)")                       # A2
start_dir = STATE_DIR / "start"
start_dir.mkdir(parents=True, exist_ok=True)
(start_dir / f"antigravity-{G3}.json").write_text(json.dumps({"session": "demo"}))
agy(agy_in(G3, "SessionStart", lastUserInput="이어서"), "Antigravity SessionStart (시작 파일: session demo)")                  # A3
(start_dir / f"antigravity-{G4}.json").write_text(json.dumps({"session": "demo", "branch": "ctx-1"}))
agy(agy_in(G4, "SessionStart", lastUserInput="이어서"), "Antigravity SessionStart (시작 파일: session demo, branch ctx-1)")
(start_dir / f"antigravity-{G5}.json").write_text(json.dumps({"session": "nope"}))
agy(agy_in(G5, "SessionStart", lastUserInput="이어서"), "Antigravity SessionStart (시작 파일: 없는 작업 세션)")
stale = start_dir / "antigravity-cccccccc-0000-4000-8000-000000000001.json"
stale.write_text(json.dumps({"session": "demo"}))
old = __import__("time").time() - 2 * 86400
os.utime(stale, (old, old))
agy(agy_in(G6, "SessionStart", lastUserInput="안녕"), "Antigravity SessionStart (하루 지난 남의 시작 파일이 있음)")              # A4
measure("하루 지난 시작 파일", {"파일": ".head/state/start/antigravity-cccccccc-….json", "수정 시각": "이틀 전"}, "지워짐" if not stale.exists() else "남음")
inbox = STATE_DIR / "inbox" / f"antigravity-{G3}"
inbox.mkdir(parents=True, exist_ok=True)
(inbox / "2026-11-23T01-00-00-000Z-11111111-1111-4111-8111-111111111111.json").write_text(json.dumps(
    {"from": f"claude:{C1}", "from_name": "head-1", "text": "로그인 시안 나왔어요", "at": "2026-11-23T01:00:00.000Z"}, ensure_ascii=False))
(inbox / "2026-11-23T01-00-01-000Z-22222222-2222-4222-8222-222222222222.json").write_text("{broken")
agy(agy_in(G3, "PreInvocation", lastUserInput="계속"), "Antigravity PreInvocation (편지함: 메시지 하나와 깨진 파일 하나)")       # A5
exchange(G3, "로그인 버튼이 두 번 눌려", "요청이 끝날 때까지 버튼을 막겠습니다.")
exchange(G3, "그렇게 해", "구현했고 시험이 통과했습니다.")
agy(agy_in(G3, "PreInvocation", lastUserInput="/compact"), "Antigravity PreInvocation (/compact)")                           # A6
trow(G3, "CHECKPOINT", "# Resuming from a compaction")
trow(G3, "USER_INPUT", "<USER_REQUEST>\n계속\n</USER_REQUEST>", "USER_EXPLICIT")
agy(agy_in(G3, "PreInvocation", lastUserInput="계속"), "Antigravity PreInvocation (압축 뒤 첫 단계: 새 CHECKPOINT)")
agy(agy_in(G3, "PreInvocation", lastUserInput="계속"), "Antigravity PreInvocation (압축 뒤 둘째 단계)")
# 0.9.14가 남긴 서브에이전트 꼴: 부모(G3)와 같은 살아 있는 pid로 쓴 presence, parent 칸 없는 등록 파일(A11에서 보이고 A15에서 정리된다)
S1, S2, S3, S4, S5, S6, S7 = (sid(i) for i in range(1, 8))
pres_dir = STATE_DIR / "presence"
live = {"pid": os.getpid(), "start": birth(os.getpid())}
for cid, said in ((G7, "살아 있는 사람 대화"), (S2, "")):
    presence_of(cid).write_text(json.dumps({"host": "antigravity", "conversation_id": cid, "cwd": str(PROJ), **live,
                                            **({"said": said} if said else {}), "at": "2026-11-23T01:30:00.000Z"}, ensure_ascii=False))
(APKG_DATA / "conversations").mkdir(parents=True, exist_ok=True)
(APKG_DATA / "conversations" / f"{S2}.json").write_text(json.dumps({"cwd": str(PROJ), "checkpoint": None}))
parent_message(S2, G3)
STATE["label"] = "Antigravity 도구 서버(초기설정 뒤 demo 프로젝트)"
a = Server("antigravity-mcp.mjs", cwd=APKG)
a.init("Antigravity 도구 서버 시작")                                                                                     # A7
M = lambda cid, root=None, parent=None: {"antigravity.google/conversation_id": cid, "antigravity.google/root_conversation_id": root or cid,
                                         **({"antigravity.google/parent_conversation_id": parent} if parent else {})}
a.call("list", {}, "Antigravity 대화의 작업 세션 목록", meta=M(G3))
a.call("save", {"summary": "s", "history": "h"}, "Antigravity 하위 대화(root가 다름)의 저장", meta=M("dddddddd-0000-4000-8000-000000000001", G3))
a.call("list", {}, "등록 안 된 Antigravity 대화의 도구 호출", meta=M("eeeeeeee-0000-4000-8000-000000000001"))         # A8
a.call("send", {"threadId": f"antigravity:{G3}", "prompt": "x"}, "Antigravity send(자기 자신)", meta=M(G3))           # A9
a.call("send", {"threadId": "nope:1", "prompt": "x"}, "Antigravity send(알 수 없는 보낼 곳)", meta=M(G3))
a.call("send", {"threadId": "antigravity:ffffffff-0000-4000-8000-000000000001", "prompt": "x"}, "Antigravity send(presence 없는 Antigravity 대화)", meta=M(G3))
a.call("send", {"threadId": f"antigravity:{G2}", "prompt": "로그인 봐 줘"}, "Antigravity send(pid 없는 presence → 다음 입력 때)", meta=M(G3))
a.call("send", {"threadId": f"antigravity:{G7}", "prompt": "로그인 봐 줘"}, "Antigravity send(살아 있는 pid지만 ACP 프로세스가 아님 → 다음 입력 때)", meta=M(G3))
a.call("send", {"threadId": "", "prompt": " "}, "Antigravity send(빈 인자)", meta=M(G3))
a.close()
STATE["label"] = "Claude 대화가 Antigravity로 보냄"
cli(["relay.mjs", str(PROJ), f"antigravity:{G2}", f"claude:{C1}"], "Claude → Antigravity 중계(presence 있음)", stdin="Claude에서 보냄")   # A10
cli(["relay.mjs", str(PROJ), "antigravity:ffffffff-0000-4000-8000-000000000002", f"claude:{C1}"], "Claude → Antigravity 중계(없는 대화)", stdin="안녕")
agy(agy_in(G2, "PreInvocation", lastUserInput="계속"), "Antigravity PreInvocation (Claude가 보낸 메시지를 받음)")
STATE["label"] = "살아 있는 Antigravity 대화 G7과 0.9.14가 남긴 서브에이전트 S2, pid 없는 G2"
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.call("conversations", {"conversation_id": C1}, "Claude에서 대화 목록(Antigravity 포함)")                              # A11
s.close()
c = Server("codex-mcp.mjs", cwd=CPKG)
c.rpc("initialize", {"protocolVersion": "2025-06-18"})
c.call("conversations", {}, "Codex에서 대화 목록(Antigravity 포함)", meta={"threadId": X2, "sessionId": X2})
c.close()
a = Server("antigravity-mcp.mjs", cwd=APKG)
a.rpc("initialize", {"protocolVersion": "2025-06-18"})
a.call("conversations", {}, "Antigravity에서 대화 목록", meta=M(G3))
a.close()
STATE["label"] = f"Antigravity, node:sqlite가 없는 Node({subprocess.run([OLD, '--version'], capture_output=True, text=True).stdout.strip()})"
agy(agy_in(G8, "SessionStart", lastUserInput="안녕"), "옛 Node · Antigravity SessionStart", node=OLD)                   # A12
trow(G3, "PLANNER_RESPONSE", "계속합니다.", "MODEL")
trow(G3, "CHECKPOINT", "# Resuming from a compaction")
agy(agy_in(G3, "PreInvocation", lastUserInput="계속"), "옛 Node · Antigravity PreInvocation (새 CHECKPOINT)", node=OLD)
(inbox / "2026-11-23T02-00-00-000Z-33333333-3333-4333-8333-333333333333.json").write_text(json.dumps(
    {"from": f"codex:{X1}", "text": "옛 Node에서도 받나요", "at": "2026-11-23T02:00:00.000Z"}, ensure_ascii=False))
agy(agy_in(G3, "PreInvocation", lastUserInput="계속"), "옛 Node · Antigravity PreInvocation (편지함 메시지)", node=OLD)
agy(agy_in(G3, "PreInvocation", lastUserInput="/compact"), "옛 Node · Antigravity PreInvocation (/compact)", node=OLD)
o = Server("antigravity-mcp.mjs", cwd=APKG, node=OLD)
o.rpc("initialize", {"protocolVersion": "2025-06-18"})
o.call("send", {"threadId": f"antigravity:{G2}", "prompt": "x"}, "옛 Node에서 Antigravity send", meta=M(G3))
o.close()
STATE["label"] = "세 도구 서버의 판 번호(serverInfo)"
infos = {}
for script, cwd in (("mcp.mjs", PROJ), ("codex-mcp.mjs", CPKG), ("antigravity-mcp.mjs", APKG)):                          # A13
    v = Server(script, cwd=cwd)
    infos[script] = v.rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "demo", "version": "0"}})["result"]["serverInfo"]
    v.close()
record("mcp", "세 도구 서버의 serverInfo", {"서버": "mcp.mjs · codex-mcp.mjs · antigravity-mcp.mjs", "method": "initialize", "plugin.json 판": VERSION},
       "\n".join(f"{k}: {json.dumps(v, ensure_ascii=False)}" for k, v in infos.items()))
bad = {k: v.get("version") for k, v in infos.items() if v.get("version") != VERSION}
if bad:
    sys.exit(f"serverInfo.version이 plugin.json 판({VERSION})과 다름: {bad}")

# ---- 서브에이전트(invoke_subagent) 꼴 입력 — 0.9.15
STATE["label"] = "Antigravity 서브에이전트(부모 G3), 초기설정 뒤 demo 프로젝트"
parent_message(S1, G3)
agy(agy_in(S1, "SessionStart"), "Antigravity 서브에이전트 SessionStart")                                                 # A14
measure("서브에이전트 시작 뒤 파일", {"대화": "S1"},
        f"presence {'있음' if presence_of(S1).exists() else '없음'} · 등록 parent={(registered(S1) or {}).get('parent')} · "
        f"작업 세션 연결 기록 {'있음' if (STATE_DIR / 'conversations' / f'antigravity-{S1}.json').exists() else '없음'}")
agy(agy_in(S2, "PreInvocation"), "Antigravity PreInvocation (0.9.14가 남긴 서브에이전트: parent 칸 없는 등록 파일·presence)")   # A15
measure("0.9.14 잔재 정리 뒤 파일", {"대화": "S2"},
        f"presence {'있음' if presence_of(S2).exists() else '없음'} · 등록 parent={(registered(S2) or {}).get('parent')}")
agy(agy_in(S1, "PreInvocation", lastUserInput="/compact"), "Antigravity 서브에이전트 PreInvocation (/compact)")          # A16
exchange(S1, "하위 일 하나", "했습니다.")
trow(S1, "CHECKPOINT", "# Resuming from a compaction")
agy(agy_in(S1, "PreInvocation"), "Antigravity 서브에이전트 PreInvocation (압축 뒤 첫 단계: 새 CHECKPOINT)")
H = [gid(i) for i in range(11, 15)]
for cid, (sender, title) in zip(H, ((f"{gid(11)}/task-1", "Background task finished"), (S1, "Message from probe-self (self)"),
                                    ("system", None), (gid(14), "Message from Parent Agent"))):
    folder = conv_dir(cid) / ".system_generated" / "messages"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "m.json").write_text(json.dumps({"id": "m", "recipient": cid, "sender": sender, "priority": "MESSAGE_PRIORITY_HIGH",
                                               "timestamp": "2026-11-23T04:00:00Z", **({"renderDetails": {"messageTitle": title}} if title else {}),
                                               "content": "x"}))
for cid, what in zip(H, ("자기 백그라운드 알림만", "부모 쪽 서브에이전트 보고만", "sender system만", "제목은 맞지만 sender가 자기")):
    agy(agy_in(cid, "SessionStart", lastUserInput="안녕"), f"Antigravity SessionStart (사람 대화, 메시지 폴더에 {what})")      # A17
measure("사람 대화 판정", {"대화": "A17의 넷"}, " · ".join(f"parent={(registered(cid) or {}).get('parent')}" for cid in H))
agy(agy_in(gid(15), "SessionStart"), "Antigravity SessionStart (메시지 폴더 없음, lastUserInput 빈 값)")              # A18
STATE["label"] = "서브에이전트 S1·S2와 부모 G3, 살아 있는 G7"
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.call("conversations", {"conversation_id": C1}, "Claude에서 대화 목록(서브에이전트 정리 뒤)")                          # A19
s.close()
a = Server("antigravity-mcp.mjs", cwd=APKG)
a.rpc("initialize", {"protocolVersion": "2025-06-18"})
a.call("conversations", {}, "Antigravity에서 대화 목록(서브에이전트 정리 뒤)", meta=M(G3))
a.call("list", {}, "서브에이전트의 list", meta=M(S1, G3, G3))                                                            # A20
a.call("todo", {"action": "add", "text": "x"}, "서브에이전트의 todo add", meta=M(S1, G3, G3))
a.call("setup", {"action": "setup"}, "서브에이전트의 setup", meta=M(S1, G3, G3))
a.close()
STATE["label"] = "Antigravity 서브에이전트, 초기설정 전 프로젝트"
parent_message(S3, G1)
agy(agy_in(S3, "SessionStart", AFRESH), "Antigravity 서브에이전트 SessionStart (초기설정 전)")                           # A21
STATE["label"] = f"Antigravity 서브에이전트, node:sqlite가 없는 Node"
agy(agy_in(S1, "SessionStart"), "옛 Node · Antigravity 서브에이전트 SessionStart", node=OLD)                            # A22
trow(S1, "CHECKPOINT", "# Resuming from a compaction")
agy(agy_in(S1, "PreInvocation"), "옛 Node · Antigravity 서브에이전트 PreInvocation (새 CHECKPOINT)", node=OLD)
STATE["label"] = "Antigravity 서브에이전트, 시작 파일과 HEAD_CONTEXT_SESSION이 있음"
parent_message(S4, G3)
(start_dir / f"antigravity-{S4}.json").write_text(json.dumps({"session": "demo"}))
stale2 = start_dir / "antigravity-cccccccc-0000-4000-8000-000000000002.json"
stale2.write_text(json.dumps({"session": "demo"}))
os.utime(stale2, (old, old))
agy(agy_in(S4, "SessionStart"), "Antigravity 서브에이전트 SessionStart (자기 시작 파일·하루 지난 남의 시작 파일·HEAD_CONTEXT_SESSION)",
    env={"HEAD_CONTEXT_SESSION": "demo"})                                                                                   # A23
measure("서브에이전트 시작 뒤 시작 파일", {"대화": "S4"},
        f"자기 시작 파일 {'남음' if (start_dir / f'antigravity-{S4}.json').exists() else '지워짐'} · 하루 지난 남의 시작 파일 {'남음' if stale2.exists() else '지워짐'} · "
        f"작업 세션 연결 기록 {'있음' if (STATE_DIR / 'conversations' / f'antigravity-{S4}.json').exists() else '없음'}")
STATE["label"] = "Antigravity 판정할 수 없는 입력"
parent_message(S5, G3)
agy({k: v for k, v in agy_in(S5, "SessionStart").items() if k != "artifactDirectoryPath"}, "Antigravity SessionStart (artifactDirectoryPath 없음, 부모 메시지는 있음)")   # A24
parent_message(S6, G3)
agy(agy_in(S7, "SessionStart", artifactDirectoryPath=str(BRAIN / S6)), "Antigravity SessionStart (artifactDirectoryPath의 폴더 이름이 대화 ID와 다름)")
S8, S9 = sid(8), sid(9)
parent_message(S8, G3)
(conv_dir(S8) / ".system_generated" / "messages" / "a-broken.json").write_text("{broken")
agy(agy_in(S8, "SessionStart"), "Antigravity SessionStart (깨진 메시지 파일 옆에 부모 메시지)")                         # A25
parent_message(S9, G3)
locked = conv_dir(S9) / ".system_generated" / "messages"
locked.chmod(0)
agy(agy_in(S9, "SessionStart", lastUserInput="안녕"), "Antigravity SessionStart (메시지 폴더를 읽을 수 없음)")
locked.chmod(0o755)
parent_message(H[0], G3, name="z-late-parent.json")
agy(agy_in(H[0], "PreInvocation", lastUserInput="계속"), "Antigravity PreInvocation (사람 대화로 판정된 뒤 부모 메시지 꼴 파일이 생김)")   # A26
measure("판정이 남은 사람 대화", {"대화": "A17 첫째"}, f"parent={(registered(H[0]) or {}).get('parent')}")

# A27(독립 검수 4, 11-23): 등록 안 된 Antigravity 대화의 도구 10개 — 모두 도구를 고르기 전에 프로젝트를 모른다며 멈춘다
STATE["label"] = "Antigravity: 등록 안 된 대화의 도구 호출 — 모든 도구"
a = Server("antigravity-mcp.mjs", cwd=APKG)
a.rpc("initialize", {"protocolVersion": "2025-06-18"})
GU = "eeeeeeee-0000-4000-8000-000000000002"
for name, args in (("list", {}), ("load", {"name": "demo"}), ("create", {"name": "d4", "context": "x"}), ("save", {"summary": "s", "history": "h"}),
                   ("branch", {"action": "create", "branch": "b"}), ("read", {"action": "map"}), ("todo", {"action": "list"}),
                   ("conversations", {}), ("setup", {"action": "setup"}), ("send", {"threadId": f"antigravity:{G3}", "prompt": "x"})):
    a.call(name, args, f"등록 안 된 Antigravity 대화의 {name}", meta=M(GU))
a.close()

# A28(독립 검수 1·5, 11-23): 편지함 폴더는 있는데 읽을 수 없음 — Antigravity는 실패 한 줄, Codex는 빈 편지함
STATE["label"] = "편지함 폴더를 읽을 수 없음(chmod 000)"
ainbox = STATE_DIR / "inbox" / f"antigravity-{G2}"
ainbox.mkdir(parents=True, exist_ok=True)
ainbox.chmod(0)
agy(agy_in(G2, "PreInvocation", lastUserInput="계속"), "Antigravity PreInvocation (편지함 폴더를 읽을 수 없음)")
ainbox.chmod(0o755)
cinbox = STATE_DIR / "inbox" / f"codex-{X1}"
cinbox.mkdir(parents=True, exist_ok=True)
cinbox.chmod(0)
hook("codex-hook.mjs", ["inbox"], {"hook_event_name": "UserPromptSubmit", "session_id": X1, "cwd": str(PROJ), "prompt": "계속"}, "Codex UserPromptSubmit · inbox (편지함 폴더를 읽을 수 없음)")
cinbox.chmod(0o755)

# A29(0.9.17): 컴팩트 뒤 먼저 할 것 — Claude·Codex 사람 대화의 compact 시작 출력 끝에 붙는다(작업 브랜치·연결 안 됨), 하위 에이전트·프로그램 실행에는 없다
STATE["label"] = "0.9.17 컴팩트 뒤 복원 — 작업 브랜치 ctx-1에 연결"
C9 = "99999999-9999-4999-8999-999999999999"
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.call("load", {"name": "demo", "branch": "ctx-1", "conversation_id": C9}, "작업 브랜치 ctx-1 불러오기(컴팩트 복원 시험용)")
s.close()
claude_start("compact", C9, parts=("session",))
STATE["label"] = "0.9.17 컴팩트 뒤 복원 — 연결 안 된 Claude 대화"
claude_start("compact", "99999999-9999-4999-8999-000000000010", parts=("session",))
STATE["label"] = "0.9.17 컴팩트 뒤 복원 — Codex 대화"
X3 = "019a0000-0000-7000-8000-0000000000dd"
cx3 = {"hook_event_name": "SessionStart", "session_id": X3, "cwd": str(PROJ), "source": "startup", "transcript_path": str(HOME / ".codex" / "sessions" / f"{X3}.jsonl")}
hook("codex-hook.mjs", ["session"], cx3, "Codex SessionStart(startup) · session (컴팩트 복원 시험용 Codex 대화)")
c = Server("codex-mcp.mjs", cwd=CPKG)
c.rpc("initialize", {"protocolVersion": "2025-06-18"})
c.call("load", {"name": "demo", "branch": "ctx-1"}, "Codex 대화가 작업 브랜치 ctx-1 불러오기", meta={"threadId": X3, "sessionId": X3})
c.close()
hook("codex-hook.mjs", ["session"], {**cx3, "source": "compact"}, "Codex SessionStart(compact) · session (작업 브랜치 ctx-1)")
hook("codex-hook.mjs", ["session"], {**cx3, "source": "compact", "agent_id": "a"}, "Codex SessionStart(compact) · session (하위 에이전트)")

# A30(0.9.17): Claude 프로그램 실행(sdk-*, HEAD_CONTEXT_PERSON 아님)은 연결 안 됐을 때 연결 안 됨 안내·첫 실행 안내를 받지 않는다
STATE["label"] = "0.9.17 Claude 프로그램 실행(sdk-cli), 연결 안 됨"
SDK = {"CLAUDE_CODE_ENTRYPOINT": "sdk-cli"}
sdk_in = lambda conv, source="startup", project=PROJ: {"hook_event_name": "SessionStart", "session_id": conv, "cwd": str(project), "source": source,
                                                        "transcript_path": str(HOME / ".claude" / "projects" / "demo" / f"{conv}.jsonl")}
hook("hook.mjs", ["session"], sdk_in("99999999-9999-4999-8999-000000000011"), "Claude SessionStart(startup) · session (sdk-cli, 연결 안 됨)", env=SDK)
hook("hook.mjs", ["session"], sdk_in("99999999-9999-4999-8999-000000000012"), "Claude SessionStart(startup) · session (sdk-cli + HEAD_CONTEXT_PERSON=1, 연결 안 됨)",
     env={**SDK, "HEAD_CONTEXT_PERSON": "1"})
hook("hook.mjs", ["session"], sdk_in("99999999-9999-4999-8999-000000000013", "compact"), "Claude SessionStart(compact) · session (sdk-cli, 연결 안 됨)", env=SDK)
STATE["label"] = "0.9.17 Claude 프로그램 실행(sdk-cli), 초기설정 전 프로젝트"
CFRESH = ROOT / "claude-fresh"
CFRESH.mkdir(parents=True, exist_ok=True)
hook("hook.mjs", ["session"], sdk_in("99999999-9999-4999-8999-000000000014", project=CFRESH), "Claude SessionStart(startup) · session (sdk-cli, 초기설정 전)",
     env={**SDK, "CLAUDE_PROJECT_DIR": str(CFRESH)})
hook("hook.mjs", ["session"], sdk_in("99999999-9999-4999-8999-000000000015", project=CFRESH), "Claude SessionStart(startup) · session (사람 대화, 초기설정 전 — 대조)",
     env={"CLAUDE_PROJECT_DIR": str(CFRESH)})

# A31(0.9.16): 짧은 말도 사람이 마지막으로 한 말(said)이 된다 — Antigravity presence의 said
STATE["label"] = "0.9.16 짧은 말 — Antigravity 사람 대화"
G16 = gid(16)
agy(agy_in(G16, "PreInvocation", lastUserInput="응"), "Antigravity PreInvocation (사람이 '응'이라고 함)")
measure("짧은 말의 said", {"대화": "G16", "lastUserInput": "응"}, f"presence said={json.dumps((json.loads(presence_of(G16).read_text()) if presence_of(G16).exists() else {}).get('said'), ensure_ascii=False)}")

# A32(검수 M1, 0.9.17): 작업 세션 머리가 상한을 넘을 때 — Claude는 시작·압축 모두, Codex는 압축 때만 context.md를 잘라 복원 블록 자리를 낸다
STATE["label"] = "0.9.17 작업 세션 머리가 9,000자를 넘음(context.md 약 1만 자)"
C20 = "99999999-9999-4999-8999-000000000020"
big = "# big\n\n긴 목적 문서로 시작 훅 상한을 넘기는 시험.\n\n" + "".join(f"- 범위 메모 {i:03d}: 로그인 화면의 문구·버튼·오류 상태를 정리한 줄이다.\n" for i in range(1, 300))
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.rpc("tools/call", {"name": "create", "arguments": {"name": "big", "context": big, "conversation_id": C20}})
s.call("branch", {"action": "create", "branch": "long-1", "conversation_id": C20}, "긴 작업 세션에 작업 브랜치 열기")
s.call("save", {"summary": "긴 목적 시험 시작", "history": "머리 자르기 확인용 기록.", "next": "압축 뒤 확인", "conversation_id": C20}, "긴 작업 세션의 작업 브랜치에 저장")
s.close()
measure("긴 작업 세션의 context.md 글자 수", {"작업 세션": "big"}, f"context.md {len(big)}자")
claude_start("startup", C20, parts=("session",))
claude_start("compact", C20, parts=("session",))
X4 = "019a0000-0000-7000-8000-0000000000ee"
cx4 = {"hook_event_name": "SessionStart", "session_id": X4, "cwd": str(PROJ), "source": "startup", "transcript_path": str(HOME / ".codex" / "sessions" / f"{X4}.jsonl")}
hook("codex-hook.mjs", ["session"], cx4, "Codex SessionStart(startup) · session (머리 자르기 시험용 Codex 대화)")
c = Server("codex-mcp.mjs", cwd=CPKG)
c.rpc("initialize", {"protocolVersion": "2025-06-18"})
c.call("load", {"name": "big", "branch": "long-1"}, "Codex 대화가 긴 작업 세션의 작업 브랜치 불러오기", meta={"threadId": X4, "sessionId": X4})
c.close()
hook("codex-hook.mjs", ["session"], cx4, "Codex SessionStart(startup) · session (긴 작업 세션 — 자르지 않음)")
hook("codex-hook.mjs", ["session"], {**cx4, "source": "compact"}, "Codex SessionStart(compact) · session (긴 작업 세션 — 머리를 잘라 복원 블록 자리)")

# ---------------------------------------------------------------- 0.9.18 터미널 Antigravity 깨우기(그래프 패치 6절 A33~A42)
# 실제 agy는 띄우지 않는다. 가짜 agy = 경로가 …/agy로 끝나는 node 스크립트(agyOwner의 이름 규칙에 걸림).
# ① loopback HTTP로 SendAgentMessage를 흉내(열쇠 헤더 검사, 받은 요청을 파일에 적음) ② agy 내부 잠금 파일을 열어 둠
# ③ 받은 명령(훅·등록 명령)을 자기 자식으로 돌림(그래야 agyOwner가 이 프로세스를 찾는다). 열쇠·포트·pid는 출력에 남기지 않는다.
FAKE_SRC = r"""
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process'), rl = require('node:readline');
const TOKEN = process.env.FAKE_TOKEN, LOG = process.env.FAKE_LOG, acp = process.argv.includes('acp');
const held = new Map();
const lockDir = path.join(process.env.HOME, '.gemini', 'antigravity-cli', 'presence');
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    const ok = acp || req.headers['x-codeium-csrf-token'] === TOKEN;
    fs.appendFileSync(LOG, JSON.stringify({ path: req.url, token: req.headers['x-codeium-csrf-token'] === TOKEN, body: JSON.parse(body || '{}') }) + '\n');
    res.writeHead(ok ? 200 : 401, { 'Content-Type': 'application/json' });
    res.end(ok ? '{}' : '{"code":"unauthenticated"}');
  });
});
server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  if (acp) {
    const dir = path.join(process.env.HOME, '.gemini', 'antigravity-cli', 'log');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `acp-server-20261123_000000-${process.pid}.log`), `Language server listening on random port at ${port} for HTTP\n`);
  }
  process.stdout.write(JSON.stringify({ ready: true, port }) + '\n');
});
rl.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  let out = {};
  if (m.op === 'run') {
    const r = cp.spawnSync(m.cmd[0], m.cmd.slice(1), { input: m.input || '', env: { ...process.env, ...(m.env || {}) }, cwd: m.cwd, encoding: 'utf8' });
    out = { stdout: r.stdout, stderr: r.stderr, code: r.status };
  } else if (m.op === 'hold') {
    fs.mkdirSync(lockDir, { recursive: true });
    held.set(m.id, fs.openSync(path.join(lockDir, `${m.id}.lock`), 'a'));
  } else if (m.op === 'release') {
    fs.closeSync(held.get(m.id)); held.delete(m.id);
  } else if (m.op === 'exit') {
    process.stdout.write('{}\n'); process.exit(0);
  }
  process.stdout.write(JSON.stringify(out) + '\n');
});
"""
FAKE_BIN = ROOT / "bin" / "agy"
FAKE_BIN.parent.mkdir(parents=True, exist_ok=True)
FAKE_BIN.write_text(FAKE_SRC)
FAKE_TOKEN = "head-context-test-csrf"
FAKE_LOG = ROOT / "fake-ls.jsonl"
FAKE_LOG.write_text("")
KEY_DIR = HOME / ".gemini" / "antigravity-cli" / "plugin_data" / "head-context" / "wake"


class FakeAgy:
    def __init__(self, *args):
        self.p = subprocess.Popen(["node", str(FAKE_BIN), *args], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                                  env={**ENV, "FAKE_TOKEN": FAKE_TOKEN, "FAKE_LOG": str(FAKE_LOG)}, cwd=PROJ)
        self.port = json.loads(self.p.stdout.readline())["port"]
        self.args = args

    def ask(self, m):
        self.p.stdin.write(json.dumps(m) + "\n")
        self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())

    def run(self, cmd, env=None, stdin=""):
        return self.ask({"op": "run", "cmd": cmd, "env": env or {}, "input": stdin, "cwd": str(PROJ)})

    def stop(self):
        try:
            self.ask({"op": "exit"})
        except Exception:
            pass
        self.p.wait(timeout=10)


def fake_label(f):
    return "가짜 agy " + (" ".join(f.args) if f.args else "(터미널)")


def agy_under(f, payload, what, node="node"):
    r = f.run([node, str(APKG / "scripts" / "antigravity-hook.mjs")], env={"PLUGIN_ROOT": str(APKG), "PLUGIN_DATA": str(APKG_DATA)},
              stdin=json.dumps(payload))
    out = r["stdout"]
    try:
        j = json.loads(out.strip().splitlines()[-1]) if out.strip() else None
        if j and "injectSteps" in j:
            out = "\n\n".join(x["systemMessage"]["systemMessage"] for x in j["injectSteps"])
    except Exception:
        pass
    record("hook", what, {"명령": "antigravity-hook.mjs", "입력": {k: scrub(v) if isinstance(v, str) else v for k, v in payload.items()},
                          "실행 자리": fake_label(f), **({"node": node} if node != "node" else {})}, out, r["stderr"], r["code"])
    return out


REG_CMD = f'node "{APKG / "scripts" / "antigravity-wake-register.mjs"}"'  # wake-command.mjs registerCommand(PLUGIN_ROOT)와 같은 글


def register_under(f, what, env, shown_env):
    r = f.run(["sh", "-c", REG_CMD], env=env) if f else None
    if r is None:
        p = subprocess.run(["sh", "-c", REG_CMD], capture_output=True, text=True, env={**ENV, **env}, cwd=PROJ)
        r = {"stdout": p.stdout, "stderr": p.stderr, "code": p.returncode}
    record("CLI", what, {"명령": "node scripts/antigravity-wake-register.mjs", "실행 자리": fake_label(f) if f else "agy 조상 없음 (run_a 아래 바로)",
                         "env": shown_env}, r["stdout"], r["stderr"], r["code"])
    return r


def pretool(what, stdin, root=APKG, via_manifest=False):
    if via_manifest:  # 설치본 hooks.json의 PreToolUse 명령 글을 agy처럼 셸 없이 플러그인 폴더에서 돌린다(진입 스크립트가 없으면 훅이 실패한다)
        manifest = json.loads((APKG / "hooks.json").read_text())
        text = next(h["command"] for g in manifest.values() for hs in g.get("PreToolUse", []) for h in hs["hooks"])
        cmd = text.split(" ")
    else:
        cmd = ["node", str(root / "scripts" / "antigravity-pretool.mjs")]
    p = subprocess.run(cmd, input=stdin, capture_output=True, text=True, env={**ENV, "PLUGIN_ROOT": str(root), "PLUGIN_DATA": str(APKG_DATA)},
                       cwd=root if via_manifest else PROJ)
    record("hook", what, {"명령": "antigravity-pretool.mjs", "입력": {"hookEventName": "PreToolUse", "stdin": scrub(stdin)},
                          **({"명령 글": "설치본 hooks.json PreToolUse command(읽어서 그대로)"} if via_manifest else {}), **({"PLUGIN_ROOT": scrub(str(root))} if root != APKG else {})},
           scrub(p.stdout), scrub(p.stderr), p.returncode)


def key_files():
    return sorted(KEY_DIR.glob("*.json")) if KEY_DIR.exists() else []


def key_state(f):
    k = next((json.loads(x.read_text()) for x in key_files() if json.loads(x.read_text()).get("pid") == f.p.pid), None)
    if k is None:
        return "이 프로세스의 기록 없음"
    mode = oct(next(x for x in key_files() if json.loads(x.read_text()).get("pid") == f.p.pid).stat().st_mode & 0o777)
    return (f"기록 있음 · 칸 {', '.join(c for c in ('asked_at', 'address', 'token', 'registered_at') if c in k)} · 권한 {mode}"
            + (f" · 열쇠 값이 시험 열쇠와 같음 {'예' if k.get('token') == FAKE_TOKEN else '아니오'}" if 'token' in k else ""))


def ls_log():
    return [json.loads(l) for l in FAKE_LOG.read_text().splitlines() if l.strip()]


# A33: 가짜 터미널 agy 아래 사람 대화의 첫 모델 호출 — 등록 지시(MSG-03)가 들어가고 요청 표시가 생긴다
STATE["label"] = "0.9.18 가짜 터미널 agy, 초기설정 뒤 demo 프로젝트"
G20, G21, G22, G23, G24, G25, G26 = (gid(i) for i in range(20, 27))
T1 = FakeAgy()
agy_under(T1, agy_in(G20, "PreInvocation", lastUserInput="안녕"), "Antigravity PreInvocation (가짜 터미널 agy, 첫 모델 호출)")
measure("등록 요청 뒤 깨우기 열쇠 기록", {"프로세스": "T1"}, key_state(T1))
# A34: 같은 프로세스의 두 번째 호출과 /clear 뒤 새 대화 — 다시 요청하지 않는다
agy_under(T1, agy_in(G20, "PreInvocation", lastUserInput="계속"), "Antigravity PreInvocation (같은 가짜 터미널 agy, 두 번째 호출)")
agy_under(T1, agy_in(G21, "PreInvocation", lastUserInput="새 대화"), "Antigravity PreInvocation (같은 가짜 터미널 agy, /clear 뒤 새 대화)")
# A35: 등록 명령(agy가 넘기는 주소·열쇠가 있음) — '등록됨' 한 줄, 기록에 주소·열쇠, 열쇠는 출력에 없음
SHOWN = {"ANTIGRAVITY_LS_ADDRESS": "localhost:<가짜 LS 포트>", "ANTIGRAVITY_CSRF_TOKEN": "<시험 열쇠>"}
r = register_under(T1, "깨우기 등록 명령 (가짜 터미널 agy 아래, 주소·열쇠 있음)",
                   {"ANTIGRAVITY_LS_ADDRESS": f"localhost:{T1.port}", "ANTIGRAVITY_CSRF_TOKEN": FAKE_TOKEN}, SHOWN)
measure("등록 뒤 깨우기 열쇠 기록", {"프로세스": "T1"},
        key_state(T1) + f" · 출력·stderr에 열쇠 {'있음' if FAKE_TOKEN in r['stdout'] + r['stderr'] else '없음'}")
# A36: 등록 명령 실패 — 주소 없음 / 주소 꼴 / agy 못 찾음 / 기록 실패
register_under(T1, "깨우기 등록 명령 (주소·열쇠 없음)", {}, {})
register_under(T1, "깨우기 등록 명령 (쓸 수 없는 주소)", {"ANTIGRAVITY_LS_ADDRESS": "example.com:80", "ANTIGRAVITY_CSRF_TOKEN": FAKE_TOKEN},
               {"ANTIGRAVITY_LS_ADDRESS": "example.com:80", "ANTIGRAVITY_CSRF_TOKEN": "<시험 열쇠>"})
register_under(None, "깨우기 등록 명령 (agy 조상 없음)", {"ANTIGRAVITY_LS_ADDRESS": "localhost:1", "ANTIGRAVITY_CSRF_TOKEN": FAKE_TOKEN},
               {"ANTIGRAVITY_LS_ADDRESS": "localhost:1", "ANTIGRAVITY_CSRF_TOKEN": "<시험 열쇠>"})
KEY_DIR.chmod(0o500)
register_under(T1, "깨우기 등록 명령 (기록 폴더에 쓸 수 없음)", {"ANTIGRAVITY_LS_ADDRESS": f"localhost:{T1.port}", "ANTIGRAVITY_CSRF_TOKEN": FAKE_TOKEN}, SHOWN)
KEY_DIR.chmod(0o700)
measure("실패 뒤 깨우기 열쇠 기록", {"프로세스": "T1"}, key_state(T1))
# A37: 도구 전 훅(PreToolUse) — 등록 명령에만 auto_approve, 나머지·오류는 allow, 진입 스크립트가 없으면 훅이 실패
STATE["label"] = "0.9.18 Antigravity 도구 전 훅(PreToolUse)"
pretool("Antigravity PreToolUse (등록 명령과 글자까지 같은 run_command)", json.dumps({"toolCall": {"name": "run_command", "args": {"CommandLine": REG_CMD}}}))
pretool("Antigravity PreToolUse (다른 셸 명령)", json.dumps({"toolCall": {"name": "run_command", "args": {"CommandLine": "ls"}}}))
pretool("Antigravity PreToolUse (등록 명령에 인자를 붙임)", json.dumps({"toolCall": {"name": "run_command", "args": {"CommandLine": REG_CMD + " x"}}}))
pretool("Antigravity PreToolUse (다른 도구)", json.dumps({"toolCall": {"name": "view_file", "args": {"AbsolutePath": "/etc/hosts"}}}))
pretool("Antigravity PreToolUse (깨진 입력)", "{")
NOPKG = ROOT / "no-plugin"
NOPKG.mkdir(parents=True, exist_ok=True)
pretool("Antigravity PreToolUse (hooks.json 명령 글, 진입 스크립트 없음)", json.dumps({"toolCall": {"name": "run_command", "args": {"CommandLine": "ls"}}}),
        root=NOPKG, via_manifest=True)
# A38: 등록된 가짜 터미널 agy가 G20 잠금을 쥔 채 세 보내기 — started, 열쇠 헤더, 본문에 원문 없음, 깨어난 턴에 원문 한 번
STATE["label"] = "0.9.18 등록된 가짜 터미널 agy가 G20을 화면에 띄움"
T1.ask({"op": "hold", "id": G20})
before = len(ls_log())
cli(["relay.mjs", str(PROJ), f"antigravity:{G20}", f"claude:{C1}"], "Claude → Antigravity 중계(등록된 터미널 대화)", stdin="Claude에서 보냄: 시안 나왔어요")
c = Server("codex-mcp.mjs", cwd=CPKG)
c.rpc("initialize", {"protocolVersion": "2025-06-18"})
c.call("send", {"threadId": f"antigravity:{G20}", "prompt": "Codex에서 보냄: 리뷰 부탁"}, "Codex send(등록된 터미널 Antigravity 대화)", meta={"threadId": X1, "sessionId": X1})
c.close()
a = Server("antigravity-mcp.mjs", cwd=APKG)
a.rpc("initialize", {"protocolVersion": "2025-06-18"})
a.call("send", {"threadId": f"antigravity:{G20}", "prompt": "Antigravity에서 보냄: 확인했어요"}, "Antigravity send(등록된 터미널 대화)", meta=M(G3))
a.close()
got = ls_log()[before:]
measure("가짜 LS가 받은 깨우기 신호", {"대화": "G20", "보낸 곳": "Claude 중계·Codex send·Antigravity send"},
        f"신호 {len(got)}건 · 열쇠 헤더 일치 {sum(1 for g in got if g['token'])}건 · 받는 대화 G20 {sum(1 for g in got if g['body'].get('recipient') == G20)}건 · "
        f"본문에 보낸 글이 든 신호 {sum(1 for g in got if any(w in json.dumps(g['body'], ensure_ascii=False) for w in ('시안', '리뷰', '확인했어요')))}건 · "
        f"본문 content: {sorted({g['body'].get('content') for g in got})}")
agy_under(T1, agy_in(G20, "PreInvocation", lastUserInput="안녕"), "Antigravity PreInvocation (깨어난 터미널 대화: 편지함 셋)")
measure("깨어난 뒤 편지함", {"대화": "G20"},
        f"남은 메시지 {len(list((STATE_DIR / 'inbox' / f'antigravity-{G20}').glob('*.json'))) if (STATE_DIR / 'inbox' / f'antigravity-{G20}').exists() else 0}개")
# A39: 화면에서 떠난 대화(잠금을 놓음) — queued, 신호 없음
STATE["label"] = "0.9.18 G20을 화면에서 떠남(G21을 띄움)"
T1.ask({"op": "release", "id": G20})
T1.ask({"op": "hold", "id": G21})
before = len(ls_log())
a = Server("antigravity-mcp.mjs", cwd=APKG)
a.rpc("initialize", {"protocolVersion": "2025-06-18"})
a.call("send", {"threadId": f"antigravity:{G20}", "prompt": "떠난 대화로 보냄"}, "Antigravity send(화면에서 떠난 터미널 대화)", meta=M(G3))
a.close()
measure("떠난 대화로 보낸 뒤 가짜 LS", {"대화": "G20"}, f"새 신호 {len(ls_log()) - before}건")
# A40: agy를 다시 띄움 — 옛 프로세스로는 queued, 새 프로세스 첫 호출에 다시 요청, 옛 기록은 지워짐
STATE["label"] = "0.9.18 가짜 터미널 agy를 다시 띄움"
T1.stop()
a = Server("antigravity-mcp.mjs", cwd=APKG)
a.rpc("initialize", {"protocolVersion": "2025-06-18"})
a.call("send", {"threadId": f"antigravity:{G20}", "prompt": "꺼진 agy로 보냄"}, "Antigravity send(쥔 agy가 꺼진 터미널 대화)", meta=M(G3))
a.close()
T2 = FakeAgy()
agy_under(T2, agy_in(G20, "PreInvocation", lastUserInput="다시 왔어"), "Antigravity PreInvocation (다시 띄운 가짜 터미널 agy, 같은 대화)")
measure("다시 띄운 뒤 깨우기 열쇠 기록", {"프로세스": "T2"},
        f"기록 파일 {len(key_files())}개 · 옛 프로세스 기록 {'남음' if any(json.loads(x.read_text()).get('pid') == T1.p.pid for x in key_files()) else '지워짐'} · 새 프로세스: {key_state(T2)}")
T2.stop()
# A41: 요청하지 않는 경우 — ACP, print 모드, --remote-agent, 서브에이전트, agy 조상 없음
STATE["label"] = "0.9.18 등록을 요청하지 않는 실행 자리"
for args, cid, what in ((("acp",), G22, "가짜 agy acp"), (("-p", "hello"), G23, "가짜 agy -p"), (("--remote-agent",), G24, "가짜 agy --remote-agent")):
    f = FakeAgy(*args)
    agy_under(f, agy_in(cid, "PreInvocation", lastUserInput="안녕"), f"Antigravity PreInvocation ({what}, 첫 모델 호출)")
    measure(f"{what}의 깨우기 열쇠 기록", {"대화": cid}, key_state(f))
    f.stop()
T3 = FakeAgy()
parent_message(sid(10), G3)
agy_under(T3, agy_in(sid(10), "PreInvocation", lastUserInput=""), "Antigravity PreInvocation (가짜 터미널 agy의 서브에이전트, 첫 모델 호출)")
measure("서브에이전트 뒤 깨우기 열쇠 기록", {"프로세스": "T3"}, key_state(T3))
agy(agy_in(G25, "PreInvocation", lastUserInput="안녕"), "Antigravity PreInvocation (agy 조상 없음, 첫 모델 호출)")
# A42: 옛 Node(node:sqlite 없음)에서도 요청한다
STATE["label"] = "0.9.18 가짜 터미널 agy, node:sqlite가 없는 Node"
agy_under(T3, agy_in(G26, "PreInvocation", lastUserInput="안녕"), "옛 Node · Antigravity PreInvocation (가짜 터미널 agy, 첫 모델 호출)", node=OLD)
measure("옛 Node 요청 뒤 깨우기 열쇠 기록", {"프로세스": "T3"}, key_state(T3))
T3.stop()

# A43(0.9.18, 043ffdb): 이미 요청받은 프로세스의 뒤 호출에서는 정리가 돌지 않는다. 정리는 프로세스가 처음 요청받을 때 한 번
STATE["label"] = "0.9.18 정리는 처음 요청 때만"
G27, G28 = gid(27), gid(28)
T4 = FakeAgy()
agy_under(T4, agy_in(G27, "PreInvocation", lastUserInput="안녕"), "Antigravity PreInvocation (가짜 터미널 agy T4, 첫 모델 호출)")
gone = subprocess.Popen(["true"])
gone.wait()
stale = KEY_DIR / f"{gone.pid}-0000000000000000.json"
stale.write_text(json.dumps({"pid": gone.pid, "start": "1", "asked_at": "2026-11-23T00:00:00.000Z"}))
agy_under(T4, agy_in(G27, "PreInvocation", lastUserInput="계속"), "Antigravity PreInvocation (T4 두 번째 호출, 죽은 프로세스의 기록이 있음)")
measure("이미 요청받은 프로세스의 뒤 호출 뒤", {"죽은 프로세스의 기록": "있음"}, f"죽은 프로세스의 기록 {'남음' if stale.exists() else '지워짐'}")
T5 = FakeAgy()
agy_under(T5, agy_in(G28, "PreInvocation", lastUserInput="안녕"), "Antigravity PreInvocation (새 가짜 터미널 agy T5, 첫 모델 호출)")
measure("새 프로세스가 처음 요청받은 뒤", {"죽은 프로세스의 기록": "있었음"}, f"죽은 프로세스의 기록 {'남음' if stale.exists() else '지워짐'}")
T4.stop()
T5.stop()


# A44(0.9.19, e57f8be): 방법론 애드온 단계(first_run.method) — setup(action=method_on)은 Codex·Antigravity에는 설치 명령,
# Claude에는 프로젝트 설정 한 줄. 단계를 끝내면 시작 안내가 더 묻지 않는다. 설정 파일이 JSON 객체가 아니면 손대지 않는다
def method_state(project):
    cfg = json.loads((project / ".head" / "config.json").read_text()).get("first_run", {})
    f = project / ".claude" / "settings.json"
    text = f.read_text() if f.exists() else ""
    try:
        st = json.loads(text) if text.strip() else {}
    except ValueError:
        st = None
    plugins = st.get("enabledPlugins") if isinstance(st, dict) else None
    keys = ", ".join(sorted(st)) if isinstance(st, dict) else f"객체 아님({text.strip()})"
    on = plugins.get("head-method@head-agent-core") if isinstance(plugins, dict) else None
    return (f"first_run.method={cfg.get('method')} · settings.json 키 {keys} · "
            f"enabledPlugins.\"head-method@head-agent-core\"={json.dumps(on)}")


STATE["label"] = "0.9.19 방법론 애드온 단계 — demo 프로젝트(초기설정·조사 끝남, 애드온 물음 전)"
measure("애드온 단계 전 상태", {"프로젝트": "demo"}, method_state(PROJ))
c = Server("codex-mcp.mjs", cwd=CPKG)
c.rpc("initialize", {"protocolVersion": "2025-06-18"})
c.call("setup", {"action": "method_on"}, "Codex setup(action=method_on)", meta={"threadId": X1, "sessionId": X1})
c.close()
measure("Codex method_on 뒤 상태", {"프로젝트": "demo"}, method_state(PROJ))
a = Server("antigravity-mcp.mjs", cwd=APKG)
a.rpc("initialize", {"protocolVersion": "2025-06-18"})
a.call("setup", {"action": "method_on"}, "Antigravity setup(action=method_on)", meta=M(G3))
a.close()
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.call("setup", {"action": "method_on"}, "Claude setup(action=method_on)")
measure("Claude method_on 뒤 상태", {"프로젝트": "demo"}, method_state(PROJ))
s.call("setup", {"action": "method_on"}, "Claude setup(action=method_on, 이미 켜짐)")
s.close()
STATE["label"] = "0.9.19 방법론 애드온 단계를 끝낸 demo 프로젝트"
claude_start("startup", C1, parts=("session",))
hook("codex-hook.mjs", ["session"], {"hook_event_name": "SessionStart", "session_id": X1, "cwd": str(PROJ), "source": "startup",
                                     "transcript_path": str(HOME / ".codex" / "sessions" / f"{X1}.jsonl")}, "Codex SessionStart(startup) · session (애드온 단계 끝남)")
STATE["label"] = "0.9.19 방법론 애드온 단계 — 새 프로젝트(설정 파일이 JSON 객체가 아님)"
PROJ_M = ROOT / "project-method"
(PROJ_M / ".claude").mkdir(parents=True, exist_ok=True)
s = Server("mcp.mjs", env={"CLAUDE_PROJECT_DIR": str(PROJ_M)}, cwd=PROJ_M)
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
(PROJ_M / ".claude" / "settings.json").write_text("[]\n")
s.call("setup", {"action": "method_on"}, "Claude setup(action=method_on, settings.json이 배열)")
measure("배열 설정 파일에 method_on 뒤 상태", {"프로젝트": "project-method"}, method_state(PROJ_M))
(PROJ_M / ".claude" / "settings.json").write_text('{"enabledPlugins": []}\n')
s.call("setup", {"action": "method_on"}, "Claude setup(action=method_on, enabledPlugins가 배열)")
measure("enabledPlugins 배열에 method_on 뒤 상태", {"프로젝트": "project-method"}, method_state(PROJ_M))
s.call("setup", {"action": "never_ask", "step": "method"}, "never_ask step=method")
measure("never_ask step=method 뒤 상태", {"프로젝트": "project-method"}, method_state(PROJ_M))
s.close()

# A46: 대화 기록 지도 — 컴팩트·/clear 복원에 이 대화가 저장한 기록
from datetime import datetime, timedelta, timezone

CA = "cccccccc-0000-4000-8000-000000000001"
CB = "cccccccc-0000-4000-8000-000000000002"
CN = "cccccccc-0000-4000-8000-000000000003"
GA, GN, GEMPTY = gid(46), gid(47), gid(48)
X5 = "019a0000-0000-7000-8000-000000000005"
STATE["label"] = "대화 기록 지도 — Claude 번갈아 저장과 옛 기록"
registry46 = HOME / ".claude" / "sessions" / "987654.json"
registry46.write_text(json.dumps({"pid": 987654, "sessionId": CA}))
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.call("create", {"name": "mapdemo", "context": "# mapdemo\n\n대화마다 자기 기록만 복원한다.", "conversation_id": CA}, "지도 작업 세션 만들기(CA)")
claude_start("startup", CA, parts=("session",))
s.call("load", {"name": "mapdemo", "conversation_id": CB}, "같은 메인에 CB 연결")
for cid, summary in ((CA, "CA 메인 1"), (CB, "CB 메인 1"), (CA, "CA 메인 2"), (CB, "CB 메인 2"), (CA, "CA 메인 3")):
    s.call("save", {"summary": summary, "history": summary + " 본문", "conversation_id": cid}, "번갈아 저장 · " + summary)
map_history = PROJ / ".head" / "sessions" / "mapdemo" / "history.md"
old_at = datetime.now(timezone.utc)
with map_history.open("a") as f:
    f.write(f"\n\n## {old_at.isoformat(timespec='milliseconds').replace('+00:00', 'Z')}\n\n요약: A0 옛 기록\n\n옛 본문\n\n")
ca_transcript = HOME / ".claude" / "projects" / "demo" / f"{CA}.jsonl"
call46 = {"type": "assistant", "sessionId": CA, "timestamp": (old_at - timedelta(seconds=2)).isoformat().replace("+00:00", "Z"),
          "message": {"content": [{"type": "tool_use", "name": "mcp__plugin_head-context_session__save", "input": {"summary": "A0 옛 기록"}}]}}
ca_transcript.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in (call46, {**call46, "forkedFrom": CB}, {**call46, "sessionId": CB})) + "\n")
s.call("branch", {"action": "create", "branch": "map-job", "conversation_id": CA}, "CA 작업 브랜치 열기(map-job)")
s.call("save", {"summary": "CA 작업 기록", "history": "지도 붙이기", "next": "지도 확인", "conversation_id": CA}, "CA 작업 브랜치 저장")
s.close()
STATE["label"] = "대화 기록 지도 — Claude compact와 clear"
claude_start("compact", CA, parts=("session", "recovery"), transcript=str(ca_transcript))
claude_start("compact", CB, parts=("recovery",))
registry46.write_text(json.dumps({"pid": 987654, "sessionId": CN}))
claude_start("clear", CN, parts=("session", "recovery", "recent"))
claude_start("compact", CN, parts=("recovery",))
hook("hook.mjs", ["recovery"], {"hook_event_name": "SessionStart", "session_id": CA, "cwd": str(PROJ), "source": "compact", "transcript_path": str(ca_transcript)},
     "Claude SessionStart(compact) · recovery (sdk-cli 복사)", env={"CLAUDE_CODE_ENTRYPOINT": "sdk-cli"})
STATE["label"] = "대화 기록 지도 — Codex compact"
cx46 = {"hook_event_name": "SessionStart", "session_id": X5, "cwd": str(PROJ), "source": "startup", "transcript_path": str(HOME / ".codex" / "sessions" / f"{X5}.jsonl")}
hook("codex-hook.mjs", ["session"], cx46, "Codex SessionStart(startup) · session (지도 대화 X5 등록)")
c = Server("codex-mcp.mjs", cwd=CPKG)
c.rpc("initialize", {"protocolVersion": "2025-06-18"})
c.call("load", {"name": "mapdemo"}, "Codex 지도 작업 세션 불러오기", meta={"threadId": X5, "sessionId": X5})
c.call("save", {"summary": "X5 기록", "history": "Codex 본문"}, "Codex 지도 기록 저장", meta={"threadId": X5, "sessionId": X5})
c.close()
hook("codex-hook.mjs", ["recovery"], {**cx46, "source": "compact"}, "Codex SessionStart(compact) · recovery (X5)")
hook("codex-hook.mjs", ["recovery"], {**cx46, "source": "compact", "agent_id": "a"}, "Codex SessionStart(compact) · recovery (하위 에이전트)")
hook("codex-hook.mjs", ["recovery"], cx46, "Codex SessionStart(startup) · recovery (없음)")
STATE["label"] = "대화 기록 지도 — Antigravity restore 옛 기록"
agy(agy_in(GA, "SessionStart"), "Antigravity SessionStart (지도 대화 GA 등록)")
a = Server("antigravity-mcp.mjs", cwd=APKG)
a.rpc("initialize", {"protocolVersion": "2025-06-18"})
a.call("load", {"name": "mapdemo"}, "Antigravity 지도 작업 세션 불러오기", meta=M(GA))
for i in (1, 2):
    a.call("save", {"summary": f"GA 기록 {i}", "history": f"GA 본문 {i}"}, f"Antigravity 지도 기록 {i} 저장", meta=M(GA))
a.close()
trow(GA, "PLANNER_RESPONSE", "옛 저장 호출", "MODEL", extra={"tool_calls": [{"name": "call_mcp_tool", "args": {
    "ServerName": '"head-context_session"', "ToolName": '"save"', "Arguments": json.dumps({"summary": "G0 옛 기록"}, ensure_ascii=False)}}]})
g_old_at = datetime.fromisoformat(TROWS[GA][-1]["created_at"].replace("Z", "+00:00")) + timedelta(seconds=1)
with map_history.open("a") as f:
    f.write(f"\n\n## {g_old_at.isoformat().replace('+00:00', 'Z')}\n\n요약: G0 옛 기록\n\n옛 GA 본문\n\n")
exchange(GA, "GA에서 하던 일", "GA 답변 원문")
trow(GA, "CHECKPOINT", "# Resuming from a compaction")
agy(agy_in(GA, "PreInvocation"), "Antigravity PreInvocation (GA restore 지도)")
STATE["label"] = "대화 기록 지도 — Antigravity /clear 이어받기"
agy_history = HOME / ".gemini" / "antigravity-cli" / "history.jsonl"
agy_history.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in (
    {"display": "/clear", "type": "slash_command", "workspace": str(PROJ), "conversationId": GA},
    {"display": "새 일", "workspace": str(PROJ), "conversationId": GN})) + "\n")
# /clear counts only when the left conversation ran in the same agy process: a stand-in agy
# writes GA's presence with its own pid and start, then runs the hook as its child.
FAKE_AGY = ROOT / "fakebin" / "agy"
FAKE_AGY.parent.mkdir(parents=True, exist_ok=True)
FAKE_AGY.write_text(f"""import fs from 'node:fs';
import path from 'node:path';
import {{ spawnSync }} from 'node:child_process';
import {{ processBirth }} from {json.dumps(str(APKG / 'core' / 'platform.mjs'))};
const [presence, left, hook] = process.argv.slice(2);
fs.mkdirSync(presence, {{ recursive: true }});
fs.writeFileSync(path.join(presence, 'antigravity-' + left + '.json'),
  JSON.stringify({{ host: 'antigravity', conversation_id: left, pid: process.pid, start: processBirth(process.pid) }}));
const r = spawnSync(process.execPath, [hook], {{ input: fs.readFileSync(0, 'utf8'), encoding: 'utf8' }});
process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status ?? 1);
""")
def agy_under(payload, what, left):
    cmd = ["node", str(FAKE_AGY), str(PROJ / ".head" / "state" / "presence"), left, str(APKG / "scripts" / "antigravity-hook.mjs")]
    p = subprocess.run(cmd, input=json.dumps(payload), capture_output=True, text=True,
                       env={**ENV, "PLUGIN_ROOT": str(APKG), "PLUGIN_DATA": str(APKG_DATA)}, cwd=payload.get("cwd", str(PROJ)))
    out = p.stdout
    try:
        j = json.loads(out.strip().splitlines()[-1]) if out.strip() else None
        if j and "injectSteps" in j:
            out = "\n\n".join(x["systemMessage"]["systemMessage"] for x in j["injectSteps"])
    except Exception:
        pass
    record("hook", what, {"명령": "antigravity-hook.mjs", "입력": {k: scrub(v) if isinstance(v, str) else v for k, v in payload.items()}}, out, p.stderr, p.returncode)
    return out
agy_under(agy_in(GN, "SessionStart", lastUserInput="새 일"), "Antigravity SessionStart (/clear GN 이어받기)", GA)
agy(agy_in(GEMPTY, "SessionStart"), "Antigravity SessionStart (history 줄 없는 새 대화)")

# 그래프 검수 L3: 연결 안 된 Claude 대화의 압축 뒤 recovery — 「연결 안 됨」 블록만, 기록이 없어 지도 절은 없다
STATE["label"] = "대화 기록 지도 — 연결 안 된 대화"
hook("hook.mjs", ["recovery"], {"hook_event_name": "SessionStart", "session_id": "cccccccc-0000-4000-8000-000000000346", "cwd": str(PROJ), "source": "compact"},
     "Claude SessionStart(compact) · recovery (연결 안 된 대화)")

# ---------------------------------------------------------------- 0.9.21 Windows 터미널 깨우기 등록과 상대 경로 훅
# A47: Windows 등록 — 등록 명령의 Windows 줄 askedOwner(windowsAncestors(process.ppid))를 Linux에서 주입으로 돌린다.
# windowsAncestors에는 PowerShell 대신 정해진 출력을 내는 run을 넣고(받은 인자는 적어 둔다), askedOwner는 따로 둔 HOME의
# 깨우기 열쇠 폴더에 둔 요청 표식을 실제로 읽는다. 표식은 claimAsk 대신 keyFile 자리에 바로 쓴다(claimAsk의 정리가
# 이 Linux에 없는 pid의 표식을 지우므로). 고른 주인에는 writeKey로 실제로 주소·열쇠를 쓴다.
WIN_HOME = ROOT / "win-home"
WIN_HOME.mkdir(parents=True, exist_ok=True)
WIN_DRIVER = ROOT / "win-register.mjs"
WIN_DRIVER.write_text(f"""import fs from 'node:fs';
import {{ windowsAncestors }} from {json.dumps(str(APKG / 'core' / 'platform.mjs'))};
import {{ askedOwner, keyDir, keyFile, writeKey, readKey }} from {json.dumps(str(APKG / 'hosts' / 'antigravity' / 'wake-key.mjs'))};
import {{ safeRoot, registerCommand }} from {json.dumps(str(APKG / 'hosts' / 'antigravity' / 'wake-command.mjs'))};
import {{ decide }} from {json.dumps(str(APKG / 'hosts' / 'antigravity' / 'pretool.mjs'))};
const c = JSON.parse(fs.readFileSync(0, 'utf8'));
if (c.op === 'command') {{
  const win = {{ windows: true }};
  const out = c.roots.map((root) => ({{ root, safeRoot: safeRoot(root, win), command: safeRoot(root, win) ? registerCommand(root, win) : null }}));
  const good = registerCommand(c.roots[0], win);
  const ask = (root, line) => decide({{ toolCall: {{ name: 'run_command', args: {{ CommandLine: line }} }} }}, {{ PLUGIN_ROOT: root }}, win).decision;
  out.push({{ decide: {{
    '/ 로 적은 등록 명령': ask(c.roots[0], good),
    '\\\\ 로 적은 같은 경로': ask(c.roots[0], good.replaceAll('/', '\\\\')),
    '쓸 수 없는 폴더(%)의 등록 명령 꼴': ask(c.roots[2], 'node "' + c.roots[2].replaceAll('\\\\', '/') + '/scripts/antigravity-wake-register.mjs"'),
  }} }});
  process.stdout.write(JSON.stringify(out, null, 1));
  process.exit(0);
}}
fs.rmSync(keyDir(), {{ recursive: true, force: true }});
fs.mkdirSync(keyDir(), {{ recursive: true, mode: 0o700 }});
for (const m of c.markers) fs.writeFileSync(keyFile(m), JSON.stringify({{ ...m, asked_at: '2026-12-04T00:00:00.000Z' }}));
const seen = [];
const run = (file, args, opts) => {{
  const script = Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
  seen.push({{ file, args: args.slice(0, -1), pid: opts.env.HEAD_CONTEXT_PID, limit: opts.env.HEAD_CONTEXT_LIMIT,
    pidInScript: script.includes(opts.env.HEAD_CONTEXT_PID) }});
  if (c.fail) throw new Error('powershell.exe failed');
  return c.out;
}};
const links = windowsAncestors(c.pid, {{ run }});
const owner = askedOwner(links);
let key = null;
if (owner.pid && owner.start) {{
  writeKey(owner, {{ address: 'localhost:9669', token: 'head-context-test-csrf' }});
  const k = readKey(owner);
  key = Object.keys(k).filter((n) => n !== 'token').concat(k.token ? ['token'] : []);
}}
const line = !owner.pid || !owner.start ? 'head-context: 깨우기 등록 안 됨 — agy 프로세스를 찾지 못했습니다.' : 'head-context: 깨우기 등록됨';
process.stdout.write(JSON.stringify({{ powershell: seen, links, owner, '등록 명령이 낼 줄': line, '쓴 열쇠 기록 칸': key,
  '남은 열쇠 폴더': fs.readdirSync(keyDir()).sort() }}, null, 1));
""")


def win(what, case, inp):
    p = subprocess.run(["node", str(WIN_DRIVER)], input=json.dumps(case), capture_output=True, text=True, env={**ENV, "HOME": str(WIN_HOME)}, cwd=PROJ)
    record("주입 실행", what, inp, scrub(p.stdout), scrub(p.stderr), p.returncode)


STATE["label"] = "0.9.21 Windows 등록(주입) — 샌드박스 안 등록 명령의 부모 사슬과 요청 표식"
SHELL_START, AGY_START, OLD_START = "639320081789692650", "639319975061278930", "638000000000000000"
WIN_IN = "Windows 부모 사슬(PowerShell 대신 정해진 출력)"
win("Windows 등록: 셸은 시작 시각을 읽고 agy는 열지 못함, agy 표식 하나",
    {"pid": 6220, "out": f"6220 {SHELL_START}\r\n28940 -\r\n", "markers": [{"pid": 28940, "start": AGY_START}]},
    {WIN_IN: ["6220 <셸 시작 시각>", "28940 -"], "요청 표식": ["28940 <agy 시작 시각>"]})
win("Windows 등록: 셸 pid에 끝난 agy의 옛 표식(다른 시작 시각)이 남음",
    {"pid": 6220, "out": f"6220 {SHELL_START}\r\n28940 -\r\n", "markers": [{"pid": 6220, "start": OLD_START}, {"pid": 28940, "start": AGY_START}]},
    {WIN_IN: ["6220 <셸 시작 시각>", "28940 -"], "요청 표식": ["6220 <옛 시작 시각>", "28940 <agy 시작 시각>"]})
win("Windows 등록: 사슬 어디에도 요청 표식 없음",
    {"pid": 6220, "out": f"6220 {SHELL_START}\r\n28940 -\r\n", "markers": [{"pid": 31000, "start": AGY_START}]},
    {WIN_IN: ["6220 <셸 시작 시각>", "28940 -"], "요청 표식": ["31000 <다른 agy 시작 시각>"]})
win("Windows 등록: 시작 시각을 못 읽은 agy 고리에 표식이 둘",
    {"pid": 6220, "out": f"6220 {SHELL_START}\r\n28940 -\r\n", "markers": [{"pid": 28940, "start": AGY_START}, {"pid": 28940, "start": OLD_START}]},
    {WIN_IN: ["6220 <셸 시작 시각>", "28940 -"], "요청 표식": ["28940 <agy 시작 시각>", "28940 <옛 시작 시각>"]})
win("Windows 등록: PowerShell 부모 사슬 조회 실패",
    {"pid": 6220, "fail": True, "out": "", "markers": [{"pid": 28940, "start": AGY_START}]},
    {WIN_IN: "실행 실패", "요청 표식": ["28940 <agy 시작 시각>"]})
STATE["label"] = "0.9.21 Windows 등록 명령 글과 도구 전 훅 판정(주입: windows 플랫폼)"
win("Windows 플러그인 폴더별 등록 명령 글과 PreToolUse 판정",
    {"op": "command", "roots": ["C:\\Users\\u\\.gemini\\config\\plugins\\head-context", "\\\\server\\share\\head-context",
                                "C:\\Users\\100%\\.gemini\\config\\plugins\\head-context", "C:\\Users\\a&b\\head-context"]},
    {"플러그인 폴더": ["C:\\Users\\u\\.gemini\\config\\plugins\\head-context", "\\\\server\\share\\head-context",
                    "C:\\Users\\100%\\.gemini\\config\\plugins\\head-context", "C:\\Users\\a&b\\head-context"]})

# A48: 상대 경로 훅 — 설치본 hooks.json의 세 명령 글을 agy처럼 셸 없이 플러그인 폴더(cwd)에서 그대로 돌린다
STATE["label"] = "0.9.21 상대 경로 훅(설치본 hooks.json 명령 글, 셸 없이 플러그인 폴더에서)"
MANIFEST = json.loads((APKG / "hooks.json").read_text())
HOOK_CMDS = {ev: h["command"] for g in MANIFEST.values() for ev, hs in g.items()
             for h in (x for item in hs for x in (item.get("hooks") or [item]))}
measure("설치본 hooks.json의 훅 명령 글", {"파일": "hooks.json"},
        "\n".join(f"{ev}: {cmd} · ${{PLUGIN_ROOT}} {'있음' if '${PLUGIN_ROOT}' in cmd else '없음'} · || {'있음' if '||' in cmd else '없음'}"
                  for ev, cmd in HOOK_CMDS.items()))


def agy_manifest(event, stdin, what):
    p = subprocess.run(HOOK_CMDS[event].split(" "), input=stdin, capture_output=True, text=True,
                       env={**ENV, "PLUGIN_ROOT": str(APKG), "PLUGIN_DATA": str(APKG_DATA)}, cwd=APKG)
    out = p.stdout
    try:
        j = json.loads(out.strip().splitlines()[-1]) if out.strip() else None
        if j and "injectSteps" in j:
            out = "\n\n".join(x["systemMessage"]["systemMessage"] for x in j["injectSteps"])
    except Exception:
        pass
    record("hook", what, {"명령 글": f"설치본 hooks.json {event} command(읽어서 그대로, 셸 없이)", "실행 자리": "플러그인 폴더(cwd)",
                          "입력": scrub(stdin)}, out, p.stderr, p.returncode)


G40 = gid(40)
agy_manifest("SessionStart", json.dumps(agy_in(G40, "SessionStart")), "Antigravity SessionStart (hooks.json 명령 글 그대로, 새 대화 G40)")
agy_manifest("PreInvocation", json.dumps(agy_in(G40, "PreInvocation", lastUserInput="안녕")), "Antigravity PreInvocation (hooks.json 명령 글 그대로, G40)")
agy_manifest("PreToolUse", json.dumps({"toolCall": {"name": "run_command", "args": {"CommandLine": REG_CMD}}}),
             "Antigravity PreToolUse (hooks.json 명령 글 그대로, 등록 명령)")
agy_manifest("PreToolUse", json.dumps({"toolCall": {"name": "run_command", "args": {"CommandLine": "ls"}}}),
             "Antigravity PreToolUse (hooks.json 명령 글 그대로, 다른 셸 명령)")

# 0.9.24: 작업 세션에 연결되지 않은 대화는 컴팩트 요약 덮어쓰기 지시·컴팩트 뒤 복원 블록·최근 원문을 받지 않는다
STATE["label"] = "0.9.24 연결 안 된 Claude 대화의 압축"
CU = "cccccccc-0000-4000-8000-000000000356"
cu_transcript = HOME / ".claude" / "projects" / "demo" / f"{CU}.jsonl"
cu_transcript.write_text("\n".join(json.dumps({**l, "sessionId": CU}, ensure_ascii=False) for l in lines) + "\n")  # C1과 같은 주고받기 2번
claude_start("startup", CU, parts=("session",), transcript=str(cu_transcript))
hook("hook.mjs", [], {"hook_event_name": "PreCompact", "session_id": CU, "cwd": str(PROJ), "trigger": "auto", "transcript_path": str(cu_transcript)},
     "Claude PreCompact (연결 안 된 대화)")
hook("hook.mjs", [], {"hook_event_name": "PreCompact", "session_id": CU, "cwd": str(PROJ), "trigger": "manual", "transcript_path": str(cu_transcript)},
     "Claude PreCompact (연결 안 된 대화, /compact)")
claude_start("compact", CU, parts=("core 1 2", "session", "recovery", "recent"), transcript=str(cu_transcript))
STATE["label"] = "0.9.24 /clear 앞 대화의 작업 세션이 없어진 Claude 대화"
CG, CK, CL = "cccccccc-0000-4000-8000-000000000357", "cccccccc-0000-4000-8000-000000000358", "cccccccc-0000-4000-8000-000000000359"
registry56 = HOME / ".claude" / "sessions" / "987656.json"
registry56.write_text(json.dumps({"pid": 987656, "sessionId": CG}))
cg_transcript = HOME / ".claude" / "projects" / "demo" / f"{CG}.jsonl"
cg_transcript.write_text("\n".join(json.dumps({**l, "sessionId": CG}, ensure_ascii=False) for l in lines) + "\n")
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.call("create", {"name": "gone", "context": "# gone\n\n곧 지울 작업 세션.", "conversation_id": CG}, "지울 작업 세션 만들기(CG)")
s.close()
claude_start("startup", CG, parts=("session",), transcript=str(cg_transcript))
registry56.write_text(json.dumps({"pid": 987656, "sessionId": CK}))
hook("hook.mjs", ["recent"], {"hook_event_name": "SessionStart", "session_id": CK, "cwd": str(PROJ), "source": "clear",
                              "transcript_path": str(cg_transcript.parent / f"{CK}.jsonl")},
     "Claude SessionStart(clear) · recent (앞 대화의 작업 세션 gone이 있을 때 — 대조)")
shutil.rmtree(PROJ / ".head" / "sessions" / "gone")
STATE["label"] = "0.9.24 /clear 앞 대화의 작업 세션 gone을 지운 뒤"
registry56.write_text(json.dumps({"pid": 987656, "sessionId": CL}))
claude_start("clear", CL, parts=("session", "recovery", "recent"), transcript=str(cg_transcript.parent / f"{CL}.jsonl"))
STATE["label"] = "0.9.24 연결 안 된 Codex 대화의 압축"
XU = "019a0000-0000-7000-8000-000000000356"
cxu = {"hook_event_name": "SessionStart", "session_id": XU, "cwd": str(PROJ), "source": "startup", "transcript_path": str(HOME / ".codex" / "sessions" / f"{XU}.jsonl")}
hook("codex-hook.mjs", ["session"], cxu, "Codex SessionStart(startup) · session (연결 안 된 대화 XU)")
hook("codex-hook.mjs", ["session"], {**cxu, "source": "compact"}, "Codex SessionStart(compact) · session (연결 안 된 대화)")
hook("codex-hook.mjs", ["recovery"], {**cxu, "source": "compact"}, "Codex SessionStart(compact) · recovery (연결 안 된 대화)")
STATE["label"] = "0.9.24 연결 안 된 Antigravity 대화의 압축"
G56 = gid(56)
agy(agy_in(G56, "SessionStart"), "Antigravity SessionStart (연결 안 된 대화 G56)")
exchange(G56, "로그인 버튼이 두 번 눌려", "요청이 끝날 때까지 버튼을 막겠습니다.")
exchange(G56, "그렇게 해", "구현했고 시험이 통과했습니다.")
agy(agy_in(G56, "PreInvocation", lastUserInput="/compact"), "Antigravity PreInvocation (/compact, 연결 안 된 대화)")
trow(G56, "CHECKPOINT", "# Resuming from a compaction")
agy(agy_in(G56, "PreInvocation", lastUserInput="계속"), "Antigravity PreInvocation (압축 뒤 첫 단계: 새 CHECKPOINT, 연결 안 된 대화)")

# 0.9.25: 새 대화를 직접 여는 클라이언트(모바일챗)의 /clear — 시작 파일 previous로 Antigravity·Codex 새 대화가
# Claude /clear처럼 앞 대화의 자리를 이어받고, 연결 기록에 previous, 「/clear 뒤 먼저 할 것」·기록 지도·앞 대화 최근 원문.
# Codex도 시작 파일(codex-<thread>.json)을 읽는다. 복원 블록에 「2. 최근 경과」 단계(작업 브랜치 read recent, 메인 read entry).
def state_file(kind, host, cid):
    f = STATE_DIR / kind / f"{host}-{cid}.json"
    return json.loads(f.read_text()) if f.exists() else None
def start_files(what, inp):
    names = sorted(x.name for x in start_dir.iterdir()) if start_dir.exists() else []
    measure(what, inp, "\n".join(names) or "(없음)")
def connection_of(what, host, cid):
    c = state_file("conversations", host, cid)
    keep = {k: c.get(k) for k in ("session", "branch", "previous") if k in c} if c else None
    measure(what, {"파일": f".head/state/conversations/{host}-<{cid[-3:]}>.json", "본 칸": "session·branch·previous"},
            json.dumps(keep, ensure_ascii=False) if keep is not None else "(없음)")
STATE["label"] = "0.9.25 시작 파일 previous — 작업 세션 cleardemo 준비"
CP0 = "cccccccc-0000-4000-8000-000000000375"
s = Server("mcp.mjs")
s.rpc("initialize", {"protocolVersion": "2025-06-18"})
s.call("create", {"name": "cleardemo", "context": "# cleardemo\n\n모바일챗 /clear를 이어받는 시험.", "conversation_id": CP0}, "작업 세션 cleardemo 만들기(CP0)")
s.call("branch", {"action": "create", "branch": "clear-job", "conversation_id": CP0}, "작업 브랜치 clear-job 열기(CP0)")
s.call("save", {"summary": "clear-job 시작: 로그인 버튼 두 번 눌림을 막는다", "history": "문제: 버튼을 두 번 누르면 요청이 두 번 간다. 목표: 요청 중 버튼을 막는다.",
                "next": "버튼 막기 구현", "conversation_id": CP0}, "clear-job 첫 기록(CP0)")
s.close()
STATE["label"] = "0.9.25 Antigravity 시작 파일 previous(모바일챗 /clear)"
GP1, GP2, GP3, GP4, GP5 = (gid(i) for i in range(75, 80))
(start_dir / f"antigravity-{GP1}.json").write_text(json.dumps({"session": "cleardemo", "branch": "clear-job"}))
agy(agy_in(GP1, "SessionStart", lastUserInput="이어서"), "Antigravity SessionStart (시작 파일: session cleardemo, branch clear-job — GP1)")
a = Server("antigravity-mcp.mjs", cwd=APKG)
a.rpc("initialize", {"protocolVersion": "2025-06-18"})
a.call("save", {"summary": "GP1 기록: 요청 중 버튼 막기 구현", "history": "요청이 끝날 때까지 disabled. 시험 통과.", "next": "모바일 화면에서 확인"},
       "Antigravity GP1 저장(clear-job)", meta=M(GP1))
a.close()
exchange(GP1, "로그인 버튼이 두 번 눌려", "요청이 끝날 때까지 버튼을 막겠습니다.")
exchange(GP1, "그렇게 해", "구현했고 시험이 통과했습니다. 기록을 남겼습니다.")
(start_dir / f"antigravity-{GP2}.json").write_text(json.dumps({"previous": GP1}))
agy(agy_in(GP2, "SessionStart", lastUserInput="/clear 뒤 계속"), "Antigravity SessionStart (시작 파일: previous GP1만 — 클라이언트 /clear)")
start_files("Antigravity 시작 파일 폴더 (GP2 시작 뒤)", {"폴더": ".head/state/start/"})
connection_of("Antigravity GP2 연결 기록", "antigravity", GP2)
(start_dir / f"antigravity-{GP3}.json").write_text(json.dumps({"session": "demo", "branch": "ctx-1", "previous": GP2}))
agy(agy_in(GP3, "SessionStart", lastUserInput="계속"), "Antigravity SessionStart (시작 파일: session demo·branch ctx-1과 previous GP2 — 앞 대화 자리가 먼저)")
connection_of("Antigravity GP3 연결 기록", "antigravity", GP3)
(start_dir / f"antigravity-{GP4}.json").write_text(json.dumps({"previous": gid(999)}))
agy(agy_in(GP4, "SessionStart", lastUserInput="계속"), "Antigravity SessionStart (시작 파일: previous가 자리 없는 대화)")
(start_dir / f"antigravity-{GP5}.json").write_text(json.dumps({"branch": "clear-job"}))
agy(agy_in(GP5, "SessionStart", lastUserInput="계속"), "Antigravity SessionStart (시작 파일: session 없이 branch만 — 잘못된 파일)")
start_files("Antigravity 시작 파일 폴더 (GP5 시작 뒤)", {"폴더": ".head/state/start/"})

STATE["label"] = "0.9.25 Codex 시작 파일 previous(모바일챗 /clear)"
X7, X8, X9, X10, X11 = (f"019a0000-0000-7000-8000-000000000{n}" for n in (375, 376, 377, 378, 379))
cx7 = {"hook_event_name": "SessionStart", "session_id": X7, "cwd": str(PROJ), "source": "startup", "transcript_path": str(HOME / ".codex" / "sessions" / f"{X7}.jsonl")}
hook("codex-hook.mjs", ["session"], cx7, "Codex SessionStart(startup) · session (앞 대화 X7 등록)")
c = Server("codex-mcp.mjs", cwd=CPKG)
c.rpc("initialize", {"protocolVersion": "2025-06-18"})
c.call("load", {"name": "cleardemo"}, "Codex X7 cleardemo 메인 불러오기", meta={"threadId": X7, "sessionId": X7})
c.call("save", {"summary": "X7 메인 기록 1: 결제 화면 문구 정함", "history": "결제 버튼 문구를 '결제하기'로 정했다."}, "Codex X7 메인 저장 1", meta={"threadId": X7, "sessionId": X7})
c.call("save", {"summary": "X7 메인 기록 2: 환불 안내 위치", "history": "환불 안내는 결제 버튼 아래."}, "Codex X7 메인 저장 2", meta={"threadId": X7, "sessionId": X7})
c.close()
def cx_item(t, type_, text):
    return {"timestamp": f"2026-12-09T01:{t:02d}:00.000Z", "type": "event_msg",
            "payload": {"type": "item_completed", "item": {"type": type_, "content": [{"type": "text" if type_ == "UserMessage" else "Text", "text": text}]}}}
Path(cx7["transcript_path"]).parent.mkdir(parents=True, exist_ok=True)
Path(cx7["transcript_path"]).write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in (
    cx_item(0, "UserMessage", "압축 전에 한 말"), cx_item(1, "AgentMessage", "압축 전 답"),
    {"timestamp": "2026-12-09T01:02:00.000Z", "type": "compacted", "payload": {"message": ""}},
    cx_item(3, "UserMessage", "결제 화면 문구 정하자"), cx_item(4, "AgentMessage", "'결제하기'로 하겠습니다."),
    {"timestamp": "2026-12-09T01:05:00.000Z", "type": "event_msg", "payload": {"type": "item_completed", "item": {"type": "ToolCall", "name": "shell"}}},
    cx_item(6, "UserMessage", "/status"),
    cx_item(7, "UserMessage", "환불 안내는 어디 둘까"), cx_item(8, "AgentMessage", "결제 버튼 아래에 두겠습니다."), cx_item(9, "AgentMessage", "기록을 남겼습니다."),
)) + "\n")
(start_dir / f"codex-{X8}.json").write_text(json.dumps({"previous": X7}))
cx8 = {**cx7, "session_id": X8, "transcript_path": str(HOME / ".codex" / "sessions" / f"{X8}.jsonl")}
for part in ("core", "instructions", "session", "context", "recovery"):
    hook("codex-hook.mjs", [part], cx8, f"Codex SessionStart(startup) · {part} (시작 파일: previous X7 — 클라이언트 /clear)")
start_files("Codex 시작 파일 폴더 (X8 다섯 칸 뒤 — 지우지 않음)", {"폴더": ".head/state/start/"})
connection_of("Codex X8 연결 기록", "codex", X8)
(start_dir / f"codex-{X9}.json").write_text(json.dumps({"session": "cleardemo", "branch": "clear-job", "previous": X7}))
cx9 = {**cx7, "session_id": X9, "transcript_path": str(HOME / ".codex" / "sessions" / f"{X9}.jsonl")}
for part in ("recovery", "session", "context"):
    hook("codex-hook.mjs", [part], cx9, f"Codex SessionStart(startup) · {part} (시작 파일: branch clear-job과 previous X7, recovery 먼저)")
connection_of("Codex X9 연결 기록", "codex", X9)
stale_cx = start_dir / "codex-019a0000-0000-7000-8000-00000000dead.json"
stale_cx.write_text(json.dumps({"session": "cleardemo"}))
os.utime(stale_cx, (old, old))
(start_dir / f"codex-{X10}.json").write_text(json.dumps({"session": "cleardemo", "branch": "clear-job"}))
cx10 = {**cx7, "session_id": X10, "transcript_path": str(HOME / ".codex" / "sessions" / f"{X10}.jsonl")}
for part in ("session", "recovery"):
    hook("codex-hook.mjs", [part], cx10, f"Codex SessionStart(startup) · {part} (시작 파일: session cleardemo, branch clear-job — previous 없음)")
start_files("Codex 시작 파일 폴더 (하루 지난 codex 파일이 있던 뒤)", {"폴더": ".head/state/start/"})
(start_dir / f"codex-{X11}.json").write_text(json.dumps({"previous": X11}))
cx11 = {**cx7, "session_id": X11, "transcript_path": str(HOME / ".codex" / "sessions" / f"{X11}.jsonl")}
for part in ("session", "context", "recovery"):
    hook("codex-hook.mjs", [part], cx11, f"Codex SessionStart(startup) · {part} (잘못된 시작 파일: previous가 자기 자신)")
hook("codex-hook.mjs", ["recovery"], {**cx8, "source": "compact"}, "Codex SessionStart(compact) · recovery (X8 — 메인 「2. 최근 경과」)")
STATE["label"] = "0.9.25 복원 블록 「최근 경과」 — Claude /clear(작업 브랜치)"
CP1 = "cccccccc-0000-4000-8000-000000000376"
registry75 = HOME / ".claude" / "sessions" / "987675.json"
registry75.write_text(json.dumps({"pid": 987675, "sessionId": CP0}))
claude_start("startup", CP0, parts=("session",))
registry75.write_text(json.dumps({"pid": 987675, "sessionId": CP1}))
claude_start("clear", CP1, parts=("session", "recovery"))

# 0.9.26: Codex SessionStart는 hooks/codex-hooks.json의 한 명령 `codex-hook.mjs start`(Codex 훅 3개)다. 한 프로세스가
# core → instructions → session → context → recovery 칸을 차례로 돌려 한 출력(additionalContext)으로 잇는다.
# 칸 하나가 실패하면 그 자리에 「이 훅(<칸>)이 작업 맥락을 넣지 못했습니다」 한 줄, 나머지 칸은 그대로. 위 칸별 실행은 그대로 둔다.
STATE["label"] = "0.9.26 Codex 시작 훅 한 명령(start)"
X12, X13, X14 = (f"019a0000-0000-7000-8000-000000000{n}" for n in (412, 413, 414))
cx12 = {**cx7, "session_id": X12, "transcript_path": str(HOME / ".codex" / "sessions" / f"{X12}.jsonl")}
(start_dir / f"codex-{X12}.json").write_text(json.dumps({"session": "cleardemo", "branch": "clear-job"}))
hook("codex-hook.mjs", ["start"], cx12, "Codex SessionStart(startup) · start (시작 파일: session cleardemo, branch clear-job — 칸 다섯이 한 출력)")
hook("codex-hook.mjs", ["start"], {**cx12, "source": "compact"}, "Codex SessionStart(compact) · start (X12 — 복원 블록이 마지막)")
hook("codex-hook.mjs", ["start"], {**cx12, "source": "resume"}, "Codex SessionStart(resume) · start (X12 — 아무것도 넣지 않음)")
cx13 = {**cx7, "session_id": X13, "transcript_path": str(HOME / ".codex" / "sessions" / f"{X13}.jsonl")}
(start_dir / f"codex-{X13}.json").write_text(json.dumps({"previous": X7}))
hook("codex-hook.mjs", ["start"], cx13, "Codex SessionStart(startup) · start (시작 파일: previous X7 — 클라이언트 /clear)")
connection_of("Codex X13 연결 기록", "codex", X13)
hook("codex-hook.mjs", ["start"], {"hook_event_name": "SessionStart", "session_id": X1, "cwd": str(PROJ), "source": "startup"},
     "옛 Node · Codex SessionStart(startup) · start", node=OLD)
PROJF = ROOT / "project-fail"
shutil.copytree(PROJ / ".head", PROJF / ".head")
shutil.rmtree(PROJF / ".head" / "state" / "conversations")
(PROJF / ".head" / "state" / "conversations").write_text("not a folder")
STATE["label"] = "0.9.26 Codex 시작 훅 start — 칸 실패(.head/state/conversations가 파일)"
hook("codex-hook.mjs", ["start"], {"hook_event_name": "SessionStart", "session_id": X14, "cwd": str(PROJF), "source": "startup",
                                   "transcript_path": str(HOME / ".codex" / "sessions" / f"{X14}.jsonl")},
     "Codex SessionStart(startup) · start (연결 기록 폴더가 파일인 프로젝트 — session·context 칸 실패)")

# 0.9.26: 등록 안 된 대화의 도구 결과는 Codex가 말하는 이 플러그인 훅의 상태(hooks/list)에 따라 4가지다
# (modified 업데이트 뒤 / untrusted 처음 설치 / trusted 새 대화 / 판정 못 함 — 이 설치에서 훅이 돈 적이 있는지로 가능성 한 문장).
# 가짜 codex(FAKE_BIN)가 설치 홈의 fake-hooks.json대로 답한다. 도구 서버는 답을 60초 기억하므로 상황마다 새 서버를 띄운다.
FAKE_CTL = HOME / ".codex" / "fake-hooks.json"
XQ = "019a0000-0000-7000-8000-000000000420"
def unregistered_call(what, root=None, cwd=CPKG, env=None, again=None):
    c = Server("codex-mcp.mjs", cwd=cwd, root=root, env=env)
    c.rpc("initialize", {"protocolVersion": "2025-06-18"})
    c.call("list", {}, what, meta={"threadId": XQ, "sessionId": XQ})
    if again:
        again()
        c.call("list", {}, what + " — 같은 서버에서 다시(상태를 trusted로 바꾼 뒤)", meta={"threadId": XQ, "sessionId": XQ})
    c.close()
def fake(mode="answer", states=()):
    FAKE_CTL.write_text(json.dumps({"mode": mode, "states": list(states)}))
STATE["label"] = "0.9.26 등록 안 된 Codex 대화 — 업데이트 뒤(훅 3개 modified)"
fake(states=["modified"] * 3)
unregistered_call("등록 안 된 대화의 list (Codex: 3 modified)", again=lambda: fake(states=["trusted"] * 3))
STATE["label"] = "0.9.26 등록 안 된 Codex 대화 — 하나라도 modified(f2 모양: 6 modified + 1 untrusted)"
fake(states=["modified"] * 6 + ["untrusted"])
unregistered_call("등록 안 된 대화의 list (Codex: 6 modified + 1 untrusted)")
STATE["label"] = "0.9.26 등록 안 된 Codex 대화 — 처음 설치(모두 untrusted)"
fake(states=["untrusted"] * 3)
unregistered_call("등록 안 된 대화의 list (Codex: 3 untrusted)")
STATE["label"] = "0.9.26 등록 안 된 Codex 대화 — 훅은 신뢰됨(모두 trusted)"
fake(states=["trusted"] * 3)
unregistered_call("등록 안 된 대화의 list (Codex: 3 trusted)")
STATE["label"] = "0.9.26 등록 안 된 Codex 대화 — 판정 못 함, 이 설치에서 훅이 돈 적 있음"
fake(states=["trusted", "untrusted", "trusted"])
unregistered_call("등록 안 된 대화의 list (Codex: trusted·untrusted 섞임)")
fake(mode="error")
unregistered_call("등록 안 된 대화의 list (Codex가 hooks/list를 모름 — JSON-RPC error)")
fake(mode="exit")
unregistered_call("등록 안 된 대화의 list (codex app-server가 곧 끝남)")
FAKE_CTL.unlink()
NO_CODEX = ROOT / "bin-node-only"
NO_CODEX.mkdir(exist_ok=True)
(NO_CODEX / "node").symlink_to(NODE)
unregistered_call("등록 안 된 대화의 list (PATH에 codex 없음)", env={"PATH": str(NO_CODEX)})
measure("가짜 codex app-server가 받은 실행 (설치 홈 .codex)", {"파일": "<CODEX_HOME>/fake-app-server.log", "본 칸": "argv·CODEX_HOME·cwd"},
        (HOME / ".codex" / "fake-app-server.log").read_text() if (HOME / ".codex" / "fake-app-server.log").exists() else "(없음)")
STATE["label"] = "0.9.26 등록 안 된 Codex 대화 — 판정 못 함, 새 설치(훅이 돈 적 없음)"
HOME2 = ROOT / "user2"
CPKG2 = HOME2 / ".codex" / "plugins" / "cache" / "head-agent-core" / "head-context" / VERSION
shutil.copytree(SRC, CPKG2)
unregistered_call("등록 안 된 대화의 list (다른 설치 홈, threads 없음 — head-context 훅 없는 홈)", root=CPKG2, cwd=CPKG2)
STATE["label"] = "0.9.26 등록 안 된 Codex 대화 — 설치가 아닌 자리(원본 폴더)에서 돈 도구 서버"
SRC2 = ROOT / "source" / "packages" / "context"  # 원본 폴더 모양(캐시 밖) 사본: 빌드가 읽는 SRC는 건드리지 않는다
shutil.copytree(SRC, SRC2)
unregistered_call("등록 안 된 대화의 list (원본 packages/context에서 띄운 서버 — Codex에 묻지 않음)", root=SRC2, cwd=SRC2)
measure("가짜 codex app-server가 받은 실행 (두 번째 설치 홈 user2/.codex, 원본 폴더 서버 뒤)", {"파일": "user2/.codex/fake-app-server.log"},
        (HOME2 / ".codex" / "fake-app-server.log").read_text() if (HOME2 / ".codex" / "fake-app-server.log").exists() else "(없음)")

# 0.9.26: Codex 설치 폴더 생성기(배포 때 유지보수자가 돌림). 임시 git 저장소(고정 작성자·시각 — 커밋 해시가 원본 내용으로만 정해짐)에
# 원본 packages/context를 커밋하고 --from HEAD → --check → 같은 원본으로 다시 --from(거절)을 돌린다. 저장소 밖은 건드리지 않는다.
STATE["label"] = "0.9.26 Codex 설치 폴더 생성기(임시 git 저장소)"
GREPO = ROOT / "repo"
shutil.copytree(SRC, GREPO / "packages" / "context")
GENV = {**ENV, "GIT_AUTHOR_NAME": "demo", "GIT_AUTHOR_EMAIL": "demo@example.invalid", "GIT_COMMITTER_NAME": "demo",
        "GIT_COMMITTER_EMAIL": "demo@example.invalid", "GIT_AUTHOR_DATE": "2026-12-09T00:00:00+09:00",
        "GIT_COMMITTER_DATE": "2026-12-09T00:00:00+09:00", "GIT_CONFIG_NOSYSTEM": "1"}
for args in (["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "source"]):
    subprocess.run(["git", *args], cwd=GREPO, env=GENV, check=True, capture_output=True)
def build_codex(args, what):
    p = subprocess.run(["node", str(GREPO / "packages" / "context" / "scripts" / "build-codex.mjs"), *args], capture_output=True, text=True,
                       env=GENV, cwd=GREPO)
    record("CLI", what, {"명령": " ".join(["node packages/context/scripts/build-codex.mjs", *args]), "자리": "임시 git 저장소(/tmp/hc-demo/repo)"},
           p.stdout, p.stderr, p.returncode)
build_codex(["--from", "HEAD"], "Codex 설치 폴더 만들기(--from HEAD)")
CXF = GREPO / "packages" / "context-codex"
measure("만든 것: packages/context-codex 파일 수·빠진 것, source.json", {"자리": "임시 git 저장소"}, "(없음)" if not CXF.exists() else
        json.dumps({"파일 수": sum(1 for x in (GREPO / "packages" / "context-codex").rglob("*") if x.is_file()),
                    "README.md": (GREPO / "packages" / "context-codex" / "README.md").exists(),
                    ".claude-plugin": (GREPO / "packages" / "context-codex" / ".claude-plugin").exists(),
                    "hosts/codex/trust.mjs": (GREPO / "packages" / "context-codex" / "hosts" / "codex" / "trust.mjs").exists(),
                    "hooks/codex-hooks.json SessionStart": [h["command"] for g in json.loads((GREPO / "packages" / "context-codex" / "hooks" / "codex-hooks.json").read_text())["hooks"]["SessionStart"] for h in g["hooks"]],
                    "source.json 칸": sorted(json.loads((GREPO / "packages" / "context-codex.source.json").read_text())),
                    "source.json version": json.loads((GREPO / "packages" / "context-codex.source.json").read_text())["version"]}, ensure_ascii=False))
build_codex(["--check"], "Codex 설치 폴더 검사(--check) — 기록과 같음")
build_codex(["--from", "HEAD"], "같은 원본으로 다시 만들기 — 판 말고 내용이 같아 거절")
build_codex([], "인자 없음 — 사용법")

OUT.write_text(json.dumps(runs, ensure_ascii=False, indent=1))
print(len(runs), "runs")
