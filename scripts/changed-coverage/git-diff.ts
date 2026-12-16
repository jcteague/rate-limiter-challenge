/** Line numbers added or modified per file, keyed by repo-relative path. */
export type ChangedLines = Map<string, Set<number>>;

const FILE_HEADER = /^\+\+\+ b\/(.+)$/;
const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

/**
 * Parses `git diff --unified=0` output into the new-side line numbers each file gained.
 * Deleted files (`+++ /dev/null`) and pure deletions (`+N,0`) contribute nothing.
 *
 * @example
 * parseChangedLines("+++ b/src/a.ts\n@@ -1,0 +2,2 @@\n");
 * // => Map { "src/a.ts" => Set { 2, 3 } }
 */
export function parseChangedLines(diffText: string): ChangedLines {
  const changed: ChangedLines = new Map();
  let current: Set<number> | undefined;
  for (const line of diffText.split("\n")) {
    const file = FILE_HEADER.exec(line)?.[1];
    if (file !== undefined) {
      current = new Set();
      changed.set(file, current);
      continue;
    }
    const hunk = HUNK_HEADER.exec(line);
    if (hunk && current) addHunkLines(current, hunk);
  }
  return changed;
}

function addHunkLines(lines: Set<number>, hunk: RegExpExecArray): void {
  const start = Number(hunk[1]);
  const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
  for (let offset = 0; offset < count; offset++) lines.add(start + offset);
}

/**
 * Marks every line of a file as changed; used for untracked files, which `git diff` omits.
 *
 * @example
 * markWholeFile(changed, "src/new.ts", 3); // src/new.ts => Set { 1, 2, 3 }
 */
export function markWholeFile(changed: ChangedLines, file: string, lineCount: number): void {
  changed.set(file, new Set(Array.from({ length: lineCount }, (_, index) => index + 1)));
}
