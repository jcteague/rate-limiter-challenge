/**
 * Fails when tests cover less than 95% of the lines or branches changed since a base ref.
 * Reads the lcov.info that `npm test` writes, so run the tests first.
 *
 * @example
 * npm test && npm run check:coverage -- origin/main
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  markWholeFile,
  parseChangedLines,
  type ChangedLines,
} from "./changed-coverage/git-diff.js";
import { parseLcov } from "./changed-coverage/lcov.js";
import { percent, summarizeChangedCoverage, type Tally } from "./changed-coverage/summarize.js";

const THRESHOLD_PERCENT = 95;
const LCOV_PATH = "coverage/lcov.info";
const SOURCE_DIR = "src";

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" });
}

function changedSince(base: string): ChangedLines {
  const mergeBase = git("merge-base", base, "HEAD").trim();
  const changed = parseChangedLines(
    git("diff", "--unified=0", "--no-color", mergeBase, "--", SOURCE_DIR),
  );
  const untracked = git("ls-files", "--others", "--exclude-standard", "--", SOURCE_DIR);
  for (const file of untracked.split("\n").filter(Boolean)) {
    markWholeFile(changed, file, readFileSync(file, "utf8").split("\n").length);
  }
  return changed;
}

function describe(name: string, tally: Tally): string {
  return `${name}: ${percent(tally).toFixed(1)}% (${tally.covered}/${tally.total})`;
}

function main(base: string | undefined): number {
  if (!base) {
    console.error("Usage: npm run check:coverage -- <base-ref>   e.g. origin/main");
    return 2;
  }
  const result = summarizeChangedCoverage(
    changedSince(base),
    parseLcov(readFileSync(LCOV_PATH, "utf8")),
  );
  console.log(`Changed-code coverage since ${base} (minimum ${THRESHOLD_PERCENT}%)`);
  console.log(`  ${describe("lines", result.lines)}`);
  console.log(`  ${describe("branches", result.branches)}`);
  const passed = [result.lines, result.branches].every(
    (tally) => percent(tally) >= THRESHOLD_PERCENT,
  );
  if (!passed) console.error(`Not covered:\n  ${result.uncovered.join("\n  ")}`);
  return passed ? 0 : 1;
}

process.exitCode = main(process.argv[2]);
