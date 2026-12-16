import { afterEach, describe, expect, it } from "vitest";
import { DEMO_METHODS, type DemoOptions } from "../../../scripts/rate-limit-demo/demo-options.js";
import { sendBurst } from "../../../scripts/rate-limit-demo/send-burst.js";
import { ControlledSender } from "../../fakes/controlled-sender.js";
import { RecordingServer } from "../../fakes/recording-server.js";
import { listenOnEphemeralPort, type ListeningApp } from "../../support/listening-app.js";
import { buildTestApp } from "../../support/test-app.js";

describe("sendBurst", () => {
  let listening: ListeningApp | undefined;

  afterEach(async () => {
    await listening?.close();
    listening = undefined;
  });

  /** The app from the spec's Background, on a real port, as the script would meet a running server. */
  async function startServer(): Promise<string> {
    listening = await listenOnEphemeralPort(buildTestApp().app);
    return listening.url;
  }

  it("sends the burst in order and reads each response's rate-limit headers", async () => {
    const url = await startServer();

    const responses = await sendBurst({
      url,
      clientKey: "globex",
      method: "POST",
      count: 22,
      parallel: false,
    });

    expect(responses.map((response) => response.status)).toEqual([
      ...Array<number>(20).fill(201),
      429,
      429,
    ]);
    expect(responses[0]).toEqual({
      index: 1,
      status: 201,
      limit: "20",
      remaining: "19",
      reset: "60",
      retryAfter: undefined,
    });
    expect(responses[21]).toEqual({
      index: 22,
      status: 429,
      limit: "20",
      remaining: "0",
      reset: "60",
      retryAfter: "60",
    });
  });

  it("sends a parallel burst all at once, and the limit still holds", async () => {
    const url = await startServer();

    const responses = await sendBurst({
      url,
      clientKey: "globex",
      method: "DELETE",
      count: 25,
      parallel: true,
    });

    expect(responses.map((response) => response.index)).toEqual(
      Array.from({ length: 25 }, (_, i) => i + 1),
    );
    expect(responses.filter((response) => response.status === 204)).toHaveLength(20);
    expect(responses.filter((response) => response.status === 429)).toHaveLength(5);
  });

  it("reaches the read route for every read method", async () => {
    const url = await startServer();

    for (const method of ["GET", "HEAD", "OPTIONS"] as const) {
      const [response] = await sendBurst({
        url,
        clientKey: "acme",
        method,
        count: 1,
        parallel: false,
      });

      expect(response?.status, method).toBe(200);
      expect(response?.limit, method).toBe("500");
    }
  });

  it("reaches an item route for every other write method", async () => {
    const url = await startServer();
    // PATCH has no route, so 404, but the limiter in front still counts it as a write.
    const rows = [
      { method: "PUT", status: 200 },
      { method: "PATCH", status: 404 },
    ] as const;

    for (const { method, status } of rows) {
      const [response] = await sendBurst({
        url,
        clientKey: "acme",
        method,
        count: 1,
        parallel: false,
      });

      expect(response?.status, method).toBe(status);
      expect(response?.limit, method).toBe("100");
    }
  });
});

describe("sendBurst, request shape", () => {
  let recorder: RecordingServer | undefined;

  afterEach(async () => {
    await recorder?.stop();
    recorder = undefined;
  });

  it("sends each method to its route, with a JSON body only for POST, PUT and PATCH", async () => {
    recorder = new RecordingServer();
    const url = await recorder.start();
    const json = { contentType: "application/json", body: '{"name":"demo"}' };
    const none = { contentType: undefined, body: "" };
    const expected = {
      GET: { url: "/api/acme/hello", ...none },
      HEAD: { url: "/api/acme/hello", ...none },
      OPTIONS: { url: "/api/acme/hello", ...none },
      POST: { url: "/api/acme/items", ...json },
      PUT: { url: "/api/acme/items/1", ...json },
      PATCH: { url: "/api/acme/items/1", ...json },
      DELETE: { url: "/api/acme/items/1", ...none },
    };

    for (const method of DEMO_METHODS) {
      await sendBurst({ url, clientKey: "acme", method, count: 1, parallel: false });
    }

    expect(recorder.requests).toEqual(
      DEMO_METHODS.map((method) => ({ method, ...expected[method] })),
    );
  });

  it("escapes the client key in the path", async () => {
    recorder = new RecordingServer();
    const url = await recorder.start();

    await sendBurst({ url, clientKey: "a/b c", method: "GET", count: 1, parallel: false });

    expect(recorder.requests[0]?.url).toBe("/api/a%2Fb%20c/hello");
  });
});

describe("sendBurst, pacing", () => {
  const options = (parallel: boolean): DemoOptions => ({
    url: "http://unused.invalid",
    clientKey: "globex",
    method: "GET",
    count: 3,
    parallel,
  });

  it("sequential: starts each request only after the previous one is answered", async () => {
    const sender = new ControlledSender();

    const burst = sendBurst(options(false), sender.send);
    await sender.finishNext();
    const startedAfterFirstAnswer = [...sender.started];
    await sender.finishNext();
    await sender.finishNext();

    expect(startedAfterFirstAnswer).toEqual([1, 2]);
    expect((await burst).map((response) => response.index)).toEqual([1, 2, 3]);
  });

  it("parallel: starts every request before any is answered", async () => {
    const sender = new ControlledSender();

    const burst = sendBurst(options(true), sender.send);
    const startedBeforeAnyAnswer = [...sender.started];
    await sender.finishNext();
    await sender.finishNext();
    await sender.finishNext();

    expect(startedBeforeAnyAnswer).toEqual([1, 2, 3]);
    expect((await burst).map((response) => response.index)).toEqual([1, 2, 3]);
  });
});
