import type { DemoMethod, DemoOptions } from "./demo-options.js";

/** One response of a burst: its status and the rate-limit headers it carried, if any. */
export interface BurstResponse {
  /** 1-based position in the burst, so a parallel burst still reports in send order. */
  readonly index: number;
  readonly status: number;
  readonly limit: string | undefined;
  readonly remaining: string | undefined;
  readonly reset: string | undefined;
  readonly retryAfter: string | undefined;
}

interface DemoRoute {
  /** Path after /api/<clientKey>/. */
  readonly path: string;
  readonly sendsBody: boolean;
}

/** The API route each method reaches (spec 001, "HTTP"). PATCH has no route but is still counted. */
const ROUTES: Readonly<Record<DemoMethod, DemoRoute>> = {
  GET: { path: "hello", sendsBody: false },
  HEAD: { path: "hello", sendsBody: false },
  OPTIONS: { path: "hello", sendsBody: false },
  POST: { path: "items", sendsBody: true },
  PUT: { path: "items/1", sendsBody: true },
  PATCH: { path: "items/1", sendsBody: true },
  DELETE: { path: "items/1", sendsBody: false },
};

/**
 * Sends `count` requests of one method as one client to a running server, one after another or
 * all at once, and reads back each response's status and rate-limit headers.
 *
 * @example
 * await sendBurst({ url: "http://localhost:3000", clientKey: "globex", method: "POST", count: 25, parallel: true });
 */
/** Sends one request of a burst. Injected so tests can control when each request is answered. */
export type SendDemoRequest = (options: DemoOptions, index: number) => Promise<BurstResponse>;

export async function sendBurst(
  options: DemoOptions,
  send: SendDemoRequest = sendDemoRequest,
): Promise<readonly BurstResponse[]> {
  const indexes = Array.from({ length: options.count }, (_, offset) => offset + 1);
  if (options.parallel) {
    return Promise.all(indexes.map((index) => send(options, index)));
  }
  const responses: BurstResponse[] = [];
  for (const index of indexes) {
    responses.push(await send(options, index));
  }
  return responses;
}

export async function sendDemoRequest(options: DemoOptions, index: number): Promise<BurstResponse> {
  const { url, clientKey, method } = options;
  const route = ROUTES[method];
  const response = await fetch(
    new URL(`/api/${encodeURIComponent(clientKey)}/${route.path}`, url),
    {
      method,
      ...(route.sendsBody && {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "demo" }),
      }),
    },
  );
  // Read the body to the end, so the connection is released for the next request.
  await response.arrayBuffer();
  const header = (name: string): string | undefined => response.headers.get(name) ?? undefined;
  return {
    index,
    status: response.status,
    limit: header("RateLimit-Limit"),
    remaining: header("RateLimit-Remaining"),
    reset: header("RateLimit-Reset"),
    retryAfter: header("Retry-After"),
  };
}
