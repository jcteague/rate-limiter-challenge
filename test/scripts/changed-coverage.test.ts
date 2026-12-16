import { describe, expect, it } from "vitest";
import { markWholeFile, parseChangedLines } from "../../scripts/changed-coverage/git-diff.js";
import { parseLcov } from "../../scripts/changed-coverage/lcov.js";
import { percent, summarizeChangedCoverage } from "../../scripts/changed-coverage/summarize.js";

describe("parseChangedLines", () => {
  it("collects new-side line numbers from each hunk", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -3,0 +4,2 @@",
      "@@ -10 +12 @@",
      "+++ b/src/b.ts",
      "@@ -1,1 +1,1 @@",
    ].join("\n");

    const changed = parseChangedLines(diff);

    expect(changed.get("src/a.ts")).toEqual(new Set([4, 5, 12]));
    expect(changed.get("src/b.ts")).toEqual(new Set([1]));
  });

  it("ignores pure deletions and deleted files", () => {
    const diff = ["+++ b/src/a.ts", "@@ -4,2 +3,0 @@", "+++ /dev/null", "@@ -1,3 +0,0 @@"].join(
      "\n",
    );

    expect(parseChangedLines(diff)).toEqual(new Map([["src/a.ts", new Set()]]));
  });
});

describe("markWholeFile", () => {
  it("marks every line of an untracked file as changed", () => {
    const changed = new Map<string, Set<number>>();

    markWholeFile(changed, "src/new.ts", 3);

    expect(changed.get("src/new.ts")).toEqual(new Set([1, 2, 3]));
  });
});

describe("parseLcov", () => {
  it("reads line hits and branch outcomes per file", () => {
    const lcov = [
      "TN:",
      "SF:src/a.ts",
      "DA:4,2",
      "DA:5,0",
      "BRDA:4,0,0,3",
      "BRDA:4,0,1,0",
      "BRDA:5,1,0,-",
      "end_of_record",
    ].join("\n");

    const file = parseLcov(lcov).get("src/a.ts");

    expect(file?.lineHits).toEqual(
      new Map([
        [4, 2],
        [5, 0],
      ]),
    );
    expect(file?.branches).toEqual([
      { line: 4, taken: true },
      { line: 4, taken: false },
      { line: 5, taken: false },
    ]);
  });

  it("ignores records before the first source file", () => {
    expect(parseLcov("DA:1,1\nSF:src/a.ts\n").get("src/a.ts")?.lineHits.size).toBe(0);
  });
});

describe("summarizeChangedCoverage", () => {
  const lcov = parseLcov(
    [
      "SF:src/a.ts",
      "DA:1,1",
      "DA:2,0",
      "DA:3,1",
      "BRDA:3,0,0,1",
      "BRDA:3,0,1,0",
      "end_of_record",
    ].join("\n"),
  );

  it("counts only instrumented lines and branches that changed", () => {
    const changed = new Map([["src/a.ts", new Set([2, 3, 99])]]);

    const result = summarizeChangedCoverage(changed, lcov);

    expect(result.lines).toEqual({ covered: 1, total: 2 });
    expect(result.branches).toEqual({ covered: 1, total: 2 });
    expect(result.uncovered).toEqual(["src/a.ts:2", "src/a.ts:3 (branch)"]);
  });

  it("skips changed files that have no coverage data", () => {
    const result = summarizeChangedCoverage(new Map([["src/types.ts", new Set([1])]]), lcov);

    expect(result.lines).toEqual({ covered: 0, total: 0 });
  });
});

describe("percent", () => {
  it("returns the covered share as a percentage", () => {
    expect(percent({ covered: 19, total: 20 })).toBe(95);
  });

  it("treats no instrumented changes as fully covered", () => {
    expect(percent({ covered: 0, total: 0 })).toBe(100);
  });
});
