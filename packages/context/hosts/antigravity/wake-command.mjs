import path from 'node:path';
import { isWindows } from '../../core/platform.mjs';
// The one registration command line. The PreInvocation hook shows it and the PreToolUse
// hook auto-approves exactly this string, so both must build it here.
// Windows: a drive-absolute root only, and none of the characters cmd.exe or PowerShell expand
// inside double quotes; the command is written with / so the model copies no backslashes.
export const safeRoot = (root, { windows = isWindows } = {}) =>
  typeof root === 'string' &&
  (windows
    ? /^[A-Za-z]:[\\/]/.test(root) && !/["$`%!^&|<>;\r\n]/.test(root)
    : path.isAbsolute(root) && !/["$`\\\r\n]/.test(root));
export const registerCommand = (root, { windows = isWindows } = {}) =>
  windows
    ? `node "${path.win32.join(root, 'scripts', 'antigravity-wake-register.mjs').replaceAll('\\', '/')}"`
    : `node "${path.join(root, 'scripts', 'antigravity-wake-register.mjs')}"`;
