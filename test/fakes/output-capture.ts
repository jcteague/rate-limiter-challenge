import type { DemoOutput } from "../../scripts/rate-limit-demo/run-demo.js";

/** Collects what the demo would print to stdout and stderr. */
export class OutputCapture implements DemoOutput {
  readonly stdout: string[] = [];
  readonly stderr: string[] = [];

  log(message: string): void {
    this.stdout.push(message);
  }

  error(message: string): void {
    this.stderr.push(message);
  }
}
