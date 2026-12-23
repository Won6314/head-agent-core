import fs from 'node:fs';
import path from 'node:path';
import { safeRoot, registerCommand } from './wake-command.mjs';
const NO_ARTIFACT =
  '계획과 정리 문서는 여기에 두지 않습니다. 이어질 내용은 작업 세션의 context.md나 work/(위키를 열었으면 wiki/)에, 임시 파일은 scratch/에 쓰세요.';
// A plan or summary agy keeps as an artifact of the conversation (its metadata, or a .md right in the artifact
// folder), in a project with HEAD records: what goes on belongs in those. scratch/ is another folder.
function artifact(input) {
  const { cwd, artifactDirectoryPath: folder, toolCall } = input || {};
  if (toolCall?.name !== 'write_file' || typeof cwd !== 'string' || !path.isAbsolute(cwd)) return false;
  if (!fs.statSync(path.join(cwd, '.head'), { throwIfNoEntry: false })?.isDirectory()) return false;
  const { ArtifactMetadata: metadata, Path: file } = toolCall.args || {};
  return (
    (metadata !== undefined && metadata !== null) ||
    (typeof file === 'string' && file.endsWith('.md') && path.dirname(file) === folder)
  );
}
// auto_approve only the plugin's own registration command, character for character.
// deny an artifact (above). Everything else is "allow" (hand over to the next hook and agy's own policy); an empty
// answer would make agy deny the tool call.
export function decide(input, env = process.env, platform = {}) {
  const root = env.PLUGIN_ROOT;
  if (
    input?.toolCall?.name === 'run_command' &&
    safeRoot(root, platform) &&
    input.toolCall.args?.CommandLine === registerCommand(root, platform)
  )
    return { decision: 'auto_approve', reason: 'head-context 깨우기 등록 명령' };
  if (artifact(input)) return { decision: 'deny', reason: NO_ARTIFACT };
  return { decision: 'allow' };
}
