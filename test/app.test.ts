import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { parseRateLimitConfig } from "../src/config/rate-limit-config.js";
import { TEST_CONFIG_FILE } from "./support/test-config.js";

const { tiers, clients } = TEST_CONFIG_FILE;

/** The Examples table of the AC-25 scenario outline. */
const AC_25_EXAMPLES = [
  { field: "the whole config", config: null, message: "config must be an object, got null" },
  {
    field: "windowSeconds",
    config: { ...TEST_CONFIG_FILE, windowSeconds: 0 },
    message: "windowSeconds must be a positive integer, got 0",
  },
  {
    field: "tiers",
    config: { ...TEST_CONFIG_FILE, tiers: {} },
    message: "tiers must define at least one tier, got {}",
  },
  {
    field: "tiers.standard.write",
    config: { ...TEST_CONFIG_FILE, tiers: { ...tiers, standard: { all: 100, write: -5 } } },
    message: "tiers.standard.write must be a positive integer, got -5",
  },
  {
    field: "clients.acme.org",
    config: { ...TEST_CONFIG_FILE, clients: { ...clients, acme: { org: "", tier: "premium" } } },
    message: 'clients.acme.org must be a non-empty string, got ""',
  },
  {
    field: "clients.acme.tier",
    config: { ...TEST_CONFIG_FILE, clients: { ...clients, acme: { org: "acme", tier: "gold" } } },
    message: 'clients.acme.tier must be one of "standard", "premium", got "gold"',
  },
];

describe("app", () => {
  it("responds to /health", async () => {
    const res = await request(createApp({ config: TEST_CONFIG_FILE })).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("responds to /api/hello", async () => {
    const res = await request(createApp({ config: TEST_CONFIG_FILE })).get("/api/hello");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: "Hello, world!" });
  });

  it("rejects a malformed JSON body with 400 before routing", async () => {
    const res = await request(createApp({ config: TEST_CONFIG_FILE }))
      .post("/api/hello")
      .set("Content-Type", "application/json")
      .send("{");
    expect(res.status).toBe(400);
  });

  it("rejects an already-parsed config, naming the field that isn't a plain object", () => {
    const parsed = parseRateLimitConfig(TEST_CONFIG_FILE);

    expect(() => createApp({ config: parsed })).toThrow(
      new Error("tiers must be an object, got a Map"),
    );
  });

  it("AC-25: Rejects invalid config with a message naming the bad value", () => {
    for (const { field, config, message } of AC_25_EXAMPLES) {
      expect(() => createApp({ config }), field).toThrow(new Error(message));
    }
  });
});
