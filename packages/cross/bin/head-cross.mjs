#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { run } from '../lib/run.mjs';

const catalog = JSON.parse(fs.readFileSync(new URL('../models.json', import.meta.url)));
const [command, ...args] = process.argv.slice(2);
const json = { type: 'boolean' };
const string = { type: 'string' };
const options = {
  json, model: string, cwd: string, runtime: string, 'prompt-file': string,
  context: string, out: string, timeout: { type: 'string', default: '1800' },
};

function models() {
  const { values } = parseArgs({ args, options: { json } });
  if (values.json) return console.log(JSON.stringify(catalog));
  for (const [runtime, list] of Object.entries(catalog.models)) {
    console.log(`\n${runtime} (${runtime === 'codex' ? 'spawn_agent' : catalog.runtimes[runtime].syntax})`);
    for (const [model, info] of Object.entries(list)) console.log(`  ${model}  ${info.summary}`);
  }
}

function writeAnswer(file, answer) {
  const temp = path.join(path.dirname(file), `.head-cross-${randomUUID()}`);
  try {
    fs.writeFileSync(temp, answer, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

async function execute() {
  const start = Date.now();
  const result = {
    ok: false, runtime: null, model: null, effort: null, durationMs: 0,
    answer: '', usage: null, error: null,
  };
  let asJson = args.includes('--json');
  let code = 2;
  try {
    const { values } = parseArgs({ args, options });
    asJson = values.json;
    const model = result.model = values.model?.trim() || null;
    if (!model) throw new Error('--model이 필요합니다.');
    if (/^(gpt-|openai\/)/i.test(model)) throw new Error('Codex 모델은 spawn_agent로 부릅니다');
    const runtime = result.runtime = values.runtime ?? (model.startsWith('gemini-') ? 'antigravity' : 'claude');
    if (!['claude', 'antigravity'].includes(runtime)) throw new Error('잘못된 --runtime');
    if (!values.cwd || !fs.statSync(values.cwd).isDirectory()) throw new Error('--cwd에 작업 폴더를 지정하세요.');
    const timeout = Number(values.timeout) * 1000;
    if (!(timeout > 0 && Number.isFinite(timeout))) throw new Error('잘못된 --timeout');
    const cwd = path.resolve(values.cwd);
    let prompt = fs.readFileSync(values['prompt-file'] ?? 0, 'utf8');
    if (!prompt.trim()) throw new Error('빈 요청입니다.');
    if (values.context !== undefined) {
      prompt = `<context>\n${fs.readFileSync(values.context, 'utf8')}\n</context>\n${prompt}`;
    }
    const known = catalog.models[runtime];
    const base = runtime === 'antigravity' ? model.replace(/-(low|medium|high|xhigh|max)$/, '') : model;
    if (!Object.hasOwn(known, model) && !Object.hasOwn(known, base)) {
      console.error(`모델 목록에 없는 이름입니다. ${model}`);
    }
    code = 4;
    await run({ cwd, prompt, timeout }, result);
    if (values.out !== undefined) writeAnswer(values.out, result.answer);
    result.ok = true;
    code = 0;
  } catch (error) {
    code = error.exitCode ?? code;
    result.error = error.message;
    console.error(result.error);
  }
  result.durationMs = Date.now() - start;
  if (asJson) console.log(JSON.stringify(result));
  else if (result.ok) console.log(result.answer);
  process.exitCode = code;
}

try {
  if (command === 'models') models();
  else if (command === 'run') await execute();
  else throw new Error('head-cross models [--json] | run --model <이름> --cwd <폴더> …');
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
