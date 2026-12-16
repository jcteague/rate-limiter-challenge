import request, { type Agent, type Test } from "supertest";
import { describe, expect, it } from "vitest";
import { buildTestApp } from "../support/test-app.js";

const READ_POLICY = '100;w=60;name="all"';
const WRITE_POLICY = '100;w=60;name="all", 20;w=60;name="write"';

/** The Examples table of the AC-6 scenario outline, each row with the request it sends. */
const AC_6_EXAMPLES: readonly {
  readonly row: string;
  readonly send: (agent: Agent) => Test;
  readonly policy: string;
}[] = [
  { row: "GET", send: (agent) => agent.get("/api/globex/hello"), policy: READ_POLICY },
  { row: "HEAD", send: (agent) => agent.head("/api/globex/hello"), policy: READ_POLICY },
  { row: "OPTIONS", send: (agent) => agent.options("/api/globex/hello"), policy: READ_POLICY },
  { row: "POST", send: (agent) => agent.post("/api/globex/items"), policy: WRITE_POLICY },
  { row: "PUT", send: (agent) => agent.put("/api/globex/items/7"), policy: WRITE_POLICY },
  { row: "PATCH", send: (agent) => agent.patch("/api/globex/items/7"), policy: WRITE_POLICY },
  { row: "DELETE", send: (agent) => agent.delete("/api/globex/items/7"), policy: WRITE_POLICY },
];

describe("rate-limit headers", () => {
  it("AC-4: An allowed read carries headers for the all limit", async () => {
    const { app } = buildTestApp();

    const res = await request(app).get("/api/globex/hello");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: "Hello, globex!" });
    expect(res.headers).toMatchObject({
      "ratelimit-limit": "100",
      "ratelimit-remaining": "99",
      "ratelimit-reset": "60",
      "ratelimit-policy": READ_POLICY,
    });
  });

  it("AC-5: An allowed write carries headers for the most constraining limit", async () => {
    const { app } = buildTestApp();

    const res = await request(app).post("/api/globex/items").send({ name: "x" });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ name: "x" });
    expect(res.headers).toMatchObject({
      "ratelimit-limit": "20",
      "ratelimit-remaining": "19",
      "ratelimit-reset": "60",
      "ratelimit-policy": WRITE_POLICY,
    });
  });

  it("AC-6: Classifies <method> as a <class>", async () => {
    for (const { row, send, policy } of AC_6_EXAMPLES) {
      const { app } = buildTestApp();

      const res = await send(request(app));

      expect(res.headers["ratelimit-policy"], row).toBe(policy);
    }
  });
});
