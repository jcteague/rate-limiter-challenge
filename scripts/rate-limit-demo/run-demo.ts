import { formatBurstReport } from "./burst-report.js";
import { parseDemoOptions, type DemoOptions } from "./demo-options.js";
import { sendBurst } from "./send-burst.js";

/** Where the demo prints: console in the real script, a capture in tests. */
export interface DemoOutput {
  log(message: string): void;
  error(message: string): void;
}

const USAGE = `Usage: npm run demo:rate-limit -- [--url http://localhost:3000] [--client globex]
       [--method GET|HEAD|OPTIONS|POST|PUT|PATCH|DELETE] [--count 25] [--parallel]`;

/**
 * Runs the demo: reads the flags, sends the burst and prints the report. Returns the exit code:
 * 0 when the burst ran, 1 when the server couldn't be reached, 2 for a bad flag.
 *
 * @example
 * process.exitCode = await runDemo(["--method", "POST", "--count", "25"], console);
 */
export async function runDemo(argv: readonly string[], output: DemoOutput): Promise<number> {
  let options: DemoOptions;
  try {
    options = parseDemoOptions(argv);
  } catch (error) {
    output.error(`${errorMessage(error)}\n${USAGE}`);
    return 2;
  }
  const { url, clientKey, method, count, parallel } = options;
  const mode = parallel ? "parallel" : "sequential";
  output.log(`Sending ${String(count)} ${mode} ${method} requests as "${clientKey}" to ${url}\n`);
  try {
    output.log(formatBurstReport(await sendBurst(options)));
  } catch (error) {
    // fetch reports a refused connection as "fetch failed"; the usual cause is no server running.
    output.error(
      `Could not reach ${url} (${errorMessage(error)}). Is the server running? Try npm run dev.`,
    );
    return 1;
  }
  return 0;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
