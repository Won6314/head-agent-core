---
name: head-cross
description: Use from Codex when a task calls for a read-only review or second opinion from Claude or Gemini. Send a single request and check the answer against the source files.
---

# head-cross

Use this skill for one independent review, analysis, or question. Give the reviewer enough context to work without the current conversation. Keep edits and command execution in the calling conversation. Use `spawn_agent` for Codex models.

Choose Claude to explore a directory or search a codebase. Gemini cannot list or search a folder. **Include the absolute path of each file Gemini should read in the prompt.** The working folder alone does not give Gemini a file list.

Run these commands from the directory containing this skill. Set `PROJECT` to the target directory and `REQUEST` to a file containing the review request.

```sh
node ../../bin/head-cross.mjs models --json
node ../../bin/head-cross.mjs run --model opus --cwd "$PROJECT" --prompt-file "$REQUEST"
printf 'Review %s for missing error handling. Cite lines.' "$PROJECT/main.mjs" |
  node ../../bin/head-cross.mjs run --model gemini-4-neon-high --cwd "$PROJECT" --json
```

Use `--context FILE` to prepend a context block. The request comes from stdin when `--prompt-file` is omitted. Use `--out FILE` to save the answer on success. The default timeout is 1800 seconds. Names starting with `gemini-` select Antigravity. Other supported names select Claude. Use `--runtime antigravity` for a partner model hosted there.

Check the exit code and stderr. On success (0), stdout contains the answer, or with `--json`, check `ok`, `model`, `effort`, and `answer`. Verify the cited files and claims yourself before adopting a finding. Report missing evidence or inaccessible files. Exit 2 indicates invalid input or an unavailable selection, 3 a missing CLI or unavailable isolation, 4 a failed run or empty answer, and 124 a timeout. A previous output file may still exist after failure.
