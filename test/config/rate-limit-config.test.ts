import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  parseRateLimitConfig,
  type ClientRecord,
  type RateLimitConfig,
  type RateLimitConfigFile,
} from "../../src/config/rate-limit-config.js";
import { LIMIT_NAMES } from "../../src/rate-limit/limit-names.js";
import { jsonText } from "../support/json-text.js";
import { TEST_CONFIG_FILE } from "../support/test-config.js";

const { tiers, clients } = TEST_CONFIG_FILE;

function clientByKey(config: RateLimitConfig, key: string): ClientRecord | undefined {
  return [...config.clients.values()].find((client) => client.key === key);
}

const name = fc.string({ minLength: 1, maxLength: 12 });
const tierLimits = fc.record({ all: fc.integer({ min: 1 }), write: fc.integer({ min: 1 }) });

/** Any config file that satisfies every rule in the spec's validation table. */
const validConfigFile: fc.Arbitrary<RateLimitConfigFile> = fc
  .record({
    windowSeconds: fc.integer({ min: 1 }),
    tiers: fc.dictionary(name, tierLimits, { minKeys: 1, maxKeys: 4 }),
  })
  .chain((base) =>
    fc
      .dictionary(
        name,
        fc.record({ org: name, tier: fc.constantFrom(...Object.keys(base.tiers)) }),
        {
          maxKeys: 5,
        },
      )
      .map((generatedClients) => ({ ...base, clients: generatedClients })),
  );

const notAPositiveInt = fc.oneof(
  fc.integer({ max: 0 }),
  fc.double({ noInteger: true, noNaN: true, noDefaultInfinity: true }),
  fc.string(),
  fc.constant(null),
);

/** The Examples table of the AC-25 scenario outline. */
const AC_25_EXAMPLES = [
  { field: "the whole config", input: null, message: "config must be an object, got null" },
  {
    field: "windowSeconds",
    input: { ...TEST_CONFIG_FILE, windowSeconds: 0 },
    message: "windowSeconds must be a positive integer, got 0",
  },
  {
    field: "tiers",
    input: { ...TEST_CONFIG_FILE, tiers: {} },
    message: "tiers must define at least one tier, got {}",
  },
  {
    field: "tiers.standard.write",
    input: { ...TEST_CONFIG_FILE, tiers: { ...tiers, standard: { all: 100, write: -5 } } },
    message: "tiers.standard.write must be a positive integer, got -5",
  },
  {
    field: "clients.acme.org",
    input: { ...TEST_CONFIG_FILE, clients: { ...clients, acme: { org: "", tier: "premium" } } },
    message: 'clients.acme.org must be a non-empty string, got ""',
  },
  {
    field: "clients.acme.tier",
    input: { ...TEST_CONFIG_FILE, clients: { ...clients, acme: { org: "acme", tier: "gold" } } },
    message: 'clients.acme.tier must be one of "standard", "premium", got "gold"',
  },
];

describe("parseRateLimitConfig", () => {
  it("AC-25: Rejects invalid config with a message naming the bad value", () => {
    for (const { field, input, message } of AC_25_EXAMPLES) {
      expect(() => parseRateLimitConfig(input), field).toThrow(new Error(message));
    }
  });

  it("parses the spec's Background config, joining each client to its tier", () => {
    const config = parseRateLimitConfig(TEST_CONFIG_FILE);

    expect(config.windowSeconds).toBe(60);
    expect([...config.tiers.keys()]).toEqual(["standard", "premium"]);
    expect(clientByKey(config, "globex-eu")).toEqual({
      key: "globex-eu",
      org: "globex",
      tier: { name: "standard", limits: { all: 100, write: 20 } },
    });
    expect(clientByKey(config, "acme")?.tier).toBe(
      [...config.tiers.values()].find((tier) => tier.name === "premium"),
    );
  });

  it("ships config/rate-limits.json with the spec's default limits and clients", () => {
    const shipped: unknown = JSON.parse(readFileSync("config/rate-limits.json", "utf8"));

    expect(parseRateLimitConfig(shipped)).toEqual(parseRateLimitConfig(TEST_CONFIG_FILE));
  });

  it("returns a deeply frozen config", () => {
    const config = parseRateLimitConfig(TEST_CONFIG_FILE);
    const client = clientByKey(config, "acme");

    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(client)).toBe(true);
    expect(Object.isFrozen(client?.tier)).toBe(true);
    expect(Object.isFrozen(client?.tier.limits)).toBe(true);
  });

  it("never matches a client key or tier name inherited from Object.prototype", () => {
    const config = parseRateLimitConfig(TEST_CONFIG_FILE);
    const inheritedTier = {
      ...TEST_CONFIG_FILE,
      clients: { acme: { org: "acme", tier: "toString" } },
    };

    expect(clientByKey(config, "constructor")).toBeUndefined();
    expect(() => parseRateLimitConfig(inheritedTier)).toThrow(
      new Error('clients.acme.tier must be one of "standard", "premium", got "toString"'),
    );
  });

  it.each([
    { field: "tiers", input: { ...TEST_CONFIG_FILE, tiers: null }, got: "null" },
    { field: "tiers.standard", input: { ...TEST_CONFIG_FILE, tiers: { standard: 5 } }, got: "5" },
    { field: "clients", input: { ...TEST_CONFIG_FILE, clients: [] }, got: "[]" },
    {
      field: "clients.acme",
      input: { ...TEST_CONFIG_FILE, clients: { acme: "premium" } },
      got: '"premium"',
    },
  ])("rejects $field when it is not an object", ({ field, input, got }) => {
    expect(() => parseRateLimitConfig(input)).toThrow(
      new Error(`${field} must be an object, got ${got}`),
    );
  });

  it("parses any valid config, keeping each tier's limits and each client's org and tier", () => {
    fc.assert(
      fc.property(validConfigFile, (file) => {
        const config = parseRateLimitConfig(file);

        expect(config.windowSeconds).toBe(file.windowSeconds);
        expect(config.tiers.size).toBe(Object.keys(file.tiers).length);
        expect(config.clients.size).toBe(Object.keys(file.clients).length);
        for (const [key, entry] of Object.entries(file.clients)) {
          const client = clientByKey(config, key);
          expect(client?.org).toBe(entry.org);
          expect(client?.tier.name).toBe(entry.tier);
          expect(client?.tier.limits).toEqual(file.tiers[entry.tier]);
        }
      }),
    );
  });

  it("rejects any tier limit that is not a positive integer, naming its path and value", () => {
    fc.assert(
      fc.property(
        validConfigFile,
        fc.constantFrom(...LIMIT_NAMES),
        notAPositiveInt,
        (file, limit, bad) => {
          const [tier, limits] = Object.entries(file.tiers)[0] ?? ["", { all: 1, write: 1 }];
          const input = { ...file, tiers: { ...file.tiers, [tier]: { ...limits, [limit]: bad } } };

          expect(() => parseRateLimitConfig(input)).toThrow(
            new Error(`tiers.${tier}.${limit} must be a positive integer, got ${jsonText(bad)}`),
          );
        },
      ),
    );
  });
});
