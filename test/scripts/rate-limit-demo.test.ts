import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const run = promisify(execFile);

describe("rate-limit-demo entry point", () => {
  it("passes its command-line flags to the demo and exits with its code", async () => {
    const result = await run(
      process.execPath,
      ["--import", "tsx", "scripts/rate-limit-demo.ts", "--count", "zero"],
      { encoding: "utf8" },
    ).then(
      () => ({ code: 0, stderr: "" }),
      (error: unknown) => ({
        code: Reflect.get(error ?? {}, "code") as unknown,
        stderr: String(Reflect.get(error ?? {}, "stderr")),
      }),
    );

    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/^count must be a positive integer, got "zero"\n/);
  });
});
