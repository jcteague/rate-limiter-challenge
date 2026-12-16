import { requirePositiveInt, type PositiveInt } from "../../src/config/config-validators.js";
import { parseRateLimitConfig, type ClientRecord } from "../../src/config/rate-limit-config.js";
import { TEST_CONFIG_FILE } from "./test-config.js";

/**
 * A client from the spec's Background config. Client keys and tiers are branded and only the
 * config parser creates them, so tests take them from it.
 */
export function testClient(clientKey: string): ClientRecord {
  const clients = [...parseRateLimitConfig(TEST_CONFIG_FILE).clients.values()];
  const client = clients.find((candidate) => candidate.key === clientKey);
  if (client === undefined) throw new Error(`no client ${clientKey} in TEST_CONFIG_FILE`);
  return client;
}

/** A PositiveInt for test data, made by the same validator the config parser uses. */
export function positiveInt(value: number): PositiveInt {
  return requirePositiveInt(value, "test value");
}
