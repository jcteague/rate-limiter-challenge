import type { ChangedLines } from "./git-diff.js";
import type { FileCoverage, LcovReport } from "./lcov.js";

/** Covered and total counts for one metric. */
export interface Tally {
  covered: number;
  total: number;
}

/** Coverage of the changed lines, plus `file:line` locations that tests never reach. */
export interface ChangedCoverage {
  readonly lines: Tally;
  readonly branches: Tally;
  readonly uncovered: string[];
}

/**
 * Restricts lcov data to changed lines. Changed lines lcov doesn't instrument
 * (blank lines, comments, type-only code, excluded files) are ignored.
 *
 * @example
 * summarizeChangedCoverage(new Map([["src/a.ts", new Set([4])]]), lcov);
 * // => { lines: { covered: 1, total: 1 }, branches: { covered: 0, total: 0 }, uncovered: [] }
 */
export function summarizeChangedCoverage(
  changed: ChangedLines,
  report: LcovReport,
): ChangedCoverage {
  const result: ChangedCoverage = {
    lines: { covered: 0, total: 0 },
    branches: { covered: 0, total: 0 },
    uncovered: [],
  };
  for (const [file, lines] of changed) {
    const coverage = report.get(file);
    if (coverage) addFile(result, { file, lines, coverage });
  }
  return result;
}

interface FileChange {
  readonly file: string;
  readonly lines: Set<number>;
  readonly coverage: FileCoverage;
}

function addFile(result: ChangedCoverage, change: FileChange): void {
  for (const [line, hits] of change.coverage.lineHits) {
    if (!change.lines.has(line)) continue;
    result.lines.total++;
    if (hits > 0) result.lines.covered++;
    else result.uncovered.push(`${change.file}:${line}`);
  }
  for (const branch of change.coverage.branches) {
    if (!change.lines.has(branch.line)) continue;
    result.branches.total++;
    if (branch.taken) result.branches.covered++;
    else result.uncovered.push(`${change.file}:${branch.line} (branch)`);
  }
}

/**
 * Percentage covered; 100 when nothing instrumented changed, so docs-only diffs pass.
 *
 * @example
 * percent({ covered: 19, total: 20 }); // => 95
 */
export function percent(tally: Tally): number {
  return tally.total === 0 ? 100 : (tally.covered / tally.total) * 100;
}
