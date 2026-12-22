// Work-branch lifetime. A work branch is opened by name when work starts and is closed by
// one thing only: a save that leaves no next. That save carries the recap, and the branch is
// merged into the nearest open branch above it (main if none) as one entry. A conversation
// ending, a process going away or a model switching to another branch closes nothing. 중단 is the one other way out:
// the user dropping the work, kept with its reason.
//
// 멈춤 is what 0.6 wrote when a conversation ended with a next still pending. It was
// closed by the old rule, not by the work, so it counts as open: still pending work.
export const OPEN = '열림',
  PAUSED = '멈춤',
  CLOSED = '끝남',
  ABANDONED = '중단';
export const isOpen = (status) => status !== CLOSED && status !== ABANDONED;
// Where a branch merges into and where its conversations go on: the nearest open branch at or
// above `stem` (`header(name)` gives a branch's header), main when none is.
export function openAt(stem, header) {
  const seen = new Set();
  while (stem && stem !== 'main' && !seen.has(stem)) {
    seen.add(stem);
    const h = header(stem);
    if (!h) return 'main';
    if (isOpen(h.status)) return stem;
    stem = h.parent;
  }
  return 'main';
}
// The entry a closed or dropped branch left on the branch above it: the tool writes the marker
// lines (상태/브랜치) that the graph turns into a merge edge and the map shows as 합침.
export const isMerge = (entry) => Boolean(entry.branch && [CLOSED, PAUSED, ABANDONED].includes(entry.status));
