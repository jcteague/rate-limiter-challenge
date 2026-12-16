import { parseArgs } from "node:util";

/** Every method the API classifies: the first three are reads, the rest writes (spec 001, decision 6). */
export const DEMO_METHODS = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"] as const;

export type DemoMethod = (typeof DEMO_METHODS)[number];

export interface DemoOptions {
  /** The running server's base URL. */
  readonly url: string;
  readonly clientKey: string;
  readonly method: DemoMethod;
  readonly count: number;
  /** Send every request at once instead of one after another. */
  readonly parallel: boolean;
}

/**
 * Reads the demo's command-line flags, filling in defaults. Throws on an unknown flag or a bad
 * value, naming the value and what was expected.
 *
 * @example
 * parseDemoOptions(["--client", "acme", "--method", "post", "--count", "120"]);
 * // { url: "http://localhost:3000", clientKey: "acme", method: "POST", count: 120, parallel: false }
 */
export function parseDemoOptions(argv: readonly string[]): DemoOptions {
  const { values } = parseArgs({
    args: [...argv],
    strict: true,
    options: {
      url: { type: "string", default: "http://localhost:3000" },
      client: { type: "string", default: "globex" },
      method: { type: "string", default: "GET" },
      count: { type: "string", default: "25" },
      parallel: { type: "boolean", default: false },
    },
  });
  return {
    url: requireHttpUrl(values.url),
    clientKey: values.client,
    method: requireDemoMethod(values.method),
    count: requirePositiveCount(values.count),
    parallel: values.parallel,
  };
}

function requireHttpUrl(value: string): string {
  const protocol = URL.canParse(value) ? new URL(value).protocol : undefined;
  if (protocol !== "http:" && protocol !== "https:") {
    throw new Error(`url must be an absolute http(s) URL, got ${JSON.stringify(value)}`);
  }
  return value;
}

function requireDemoMethod(value: string): DemoMethod {
  const method = DEMO_METHODS.find((candidate) => candidate === value.toUpperCase());
  if (method === undefined) {
    throw new Error(
      `method must be one of ${DEMO_METHODS.join(", ")}, got ${JSON.stringify(value)}`,
    );
  }
  return method;
}

function requirePositiveCount(value: string): number {
  // Digits only, so "1e3", "1.5" and "-2" are rejected rather than coerced by Number().
  const count = /^\d+$/.test(value) ? Number(value) : 0;
  if (count < 1) {
    throw new Error(`count must be a positive integer, got ${JSON.stringify(value)}`);
  }
  return count;
}
