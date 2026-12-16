import { once } from "node:events";
import { createServer, type Server } from "node:http";

export interface RecordedRequest {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly contentType: string | undefined;
  readonly body: string;
}

/** An HTTP server that answers every request with 200 and records what each one carried. */
export class RecordingServer {
  readonly requests: RecordedRequest[] = [];
  readonly #server: Server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => (body += chunk));
    req.on("end", () => {
      const { method, url, headers } = req;
      this.requests.push({ method, url, contentType: headers["content-type"], body });
      res.end();
    });
  });

  /** Starts listening on an ephemeral port and returns the base URL. */
  async start(): Promise<string> {
    this.#server.listen(0, "127.0.0.1");
    await once(this.#server, "listening");
    const address = this.#server.address();
    if (address === null || typeof address === "string") throw new Error("expected a TCP address");
    return `http://127.0.0.1:${String(address.port)}`;
  }

  async stop(): Promise<void> {
    this.#server.closeAllConnections();
    this.#server.close();
    await once(this.#server, "close");
  }
}
