/** One branch outcome from an lcov `BRDA` record. */
export interface BranchRecord {
  readonly line: number;
  readonly taken: boolean;
}

/** Instrumented lines (line → hit count) and branches for one source file. */
export interface FileCoverage {
  readonly lineHits: Map<number, number>;
  readonly branches: BranchRecord[];
}

/** Coverage per file, keyed by the `SF:` path as written in lcov.info. */
export type LcovReport = Map<string, FileCoverage>;

/**
 * Parses the `SF`, `DA` and `BRDA` records of an lcov.info file.
 * A `BRDA` hit count of `-` means the branch's condition never ran, so it counts as not taken.
 *
 * @example
 * parseLcov("SF:src/a.ts\nDA:4,2\nBRDA:5,0,0,-\nend_of_record\n").get("src/a.ts");
 * // => { lineHits: Map { 4 => 2 }, branches: [{ line: 5, taken: false }] }
 */
export function parseLcov(lcovText: string): LcovReport {
  const report: LcovReport = new Map();
  let current: FileCoverage | undefined;
  for (const record of lcovText.split("\n")) {
    const [tag, value = ""] = splitRecord(record);
    if (tag === "SF") {
      current = { lineHits: new Map(), branches: [] };
      report.set(value, current);
    } else if (current) {
      addRecord(current, tag, value);
    }
  }
  return report;
}

function splitRecord(record: string): [string, string?] {
  const colon = record.indexOf(":");
  return colon === -1 ? [record.trim()] : [record.slice(0, colon), record.slice(colon + 1).trim()];
}

function addRecord(coverage: FileCoverage, tag: string, value: string): void {
  const fields = value.split(",");
  if (tag === "DA") {
    coverage.lineHits.set(Number(fields[0]), Number(fields[1]));
  } else if (tag === "BRDA") {
    const hits = fields[3] ?? "-";
    coverage.branches.push({ line: Number(fields[0]), taken: hits !== "-" && Number(hits) > 0 });
  }
}
