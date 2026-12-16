import type { DestinationStream } from "pino";

/**
 * A pino destination that keeps every line it receives, parsed. "A log line includes" in the spec
 * means some entry of `lines` has at least those fields (spec 001, "Test setup").
 */
export class LogCapture implements DestinationStream {
  readonly lines: unknown[] = [];

  write(line: string): void {
    this.lines.push(JSON.parse(line) as unknown);
  }

  /** The lines whose `event` field is `event`. */
  withEvent(event: string): unknown[] {
    return this.#where("event", event);
  }

  /** The lines whose `msg` field is `msg`, such as pino-http's "request completed". */
  withMsg(msg: string): unknown[] {
    return this.#where("msg", msg);
  }

  #where(field: string, value: string): unknown[] {
    return this.lines.filter(
      (line) => typeof line === "object" && line !== null && Reflect.get(line, field) === value,
    );
  }
}
