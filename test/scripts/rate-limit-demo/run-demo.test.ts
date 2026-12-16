import { afterEach, describe, expect, it } from "vitest";
import { runDemo } from "../../../scripts/rate-limit-demo/run-demo.js";
import { OutputCapture } from "../../fakes/output-capture.js";
import { RecordingServer } from "../../fakes/recording-server.js";
import { listenOnEphemeralPort, type ListeningApp } from "../../support/listening-app.js";
import { buildTestApp } from "../../support/test-app.js";

describe("runDemo", () => {
  let listening: ListeningApp | undefined;

  afterEach(async () => {
    await listening?.close();
    listening = undefined;
  });

  it("prints what it is about to send, then the burst report, and succeeds", async () => {
    listening = await listenOnEphemeralPort(buildTestApp().app);
    const output = new OutputCapture();

    const exitCode = await runDemo(
      ["--url", listening.url, "--method", "POST", "--count", "21", "--parallel"],
      output,
    );

    expect(exitCode).toBe(0);
    expect(output.stderr).toEqual([]);
    expect(output.stdout[0]).toBe(
      `Sending 21 parallel POST requests as "globex" to ${listening.url}\n`,
    );
    expect(output.stdout[1]?.split("\n").slice(-2)).toEqual([
      "201 × 20, 429 × 1",
      "First 429 at request #21; retry after 60s.",
    ]);
  });

  it("names sequential bursts as sequential", async () => {
    const recorder = new RecordingServer();
    const url = await recorder.start();
    const output = new OutputCapture();

    await runDemo(["--url", url, "--count", "1"], output);
    await recorder.stop();

    expect(output.stdout[0]).toBe(`Sending 1 sequential GET requests as "globex" to ${url}\n`);
  });

  it("exits 2 with the problem and the usage when a flag is bad, sending nothing", async () => {
    const output = new OutputCapture();

    const exitCode = await runDemo(["--count", "zero"], output);

    expect(exitCode).toBe(2);
    expect(output.stdout).toEqual([]);
    expect(output.stderr).toHaveLength(1);
    expect(output.stderr[0]).toMatch(/^count must be a positive integer, got "zero"\nUsage: /);
  });

  it("exits 1 and suggests starting the server when nothing answers", async () => {
    // Listen, then close, so the port is one nothing answers on.
    const closed = await listenOnEphemeralPort(buildTestApp().app);
    await closed.close();
    const output = new OutputCapture();

    const exitCode = await runDemo(["--url", closed.url, "--count", "1"], output);

    expect(exitCode).toBe(1);
    expect(output.stderr).toEqual([
      `Could not reach ${closed.url} (fetch failed). Is the server running? Try npm run dev.`,
    ]);
  });
});
