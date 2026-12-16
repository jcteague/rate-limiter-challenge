import type { RateLimitConfigFile } from "../../src/config/rate-limit-config.js";

/** The spec's Background config (specs/001-tenant-rate-limiting.md), in the JSON file's shape. */
export const TEST_CONFIG_FILE: RateLimitConfigFile = {
  windowSeconds: 60,
  tiers: {
    standard: { all: 100, write: 20 },
    premium: { all: 500, write: 100 },
  },
  clients: {
    acme: { org: "acme", tier: "premium" },
    globex: { org: "globex", tier: "standard" },
    "globex-eu": { org: "globex", tier: "standard" },
  },
};
