import { once } from "node:events";
import type { Express } from "express";

export interface ListeningApp {
  /** Base URL, e.g. http://127.0.0.1:53124. */
  readonly url: string;
  close(): Promise<void>;
}

/**
 * Puts an app on an ephemeral localhost port, for code that speaks real HTTP to a running server,
 * such as the rate-limit demo script.
 *
 * @example
 * const listening = await listenOnEphemeralPort(buildTestApp().app);
 * await fetch(`${listening.url}/health`);
 * await listening.close();
 */
export async function listenOnEphemeralPort(app: Express): Promise<ListeningApp> {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("expected a TCP address");
  return {
    url: `http://127.0.0.1:${String(address.port)}`,
    async close() {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}
