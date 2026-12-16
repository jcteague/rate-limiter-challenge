import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { InMemoryClientDirectory } from "../../src/clients/client-directory.js";
import { parseRateLimitConfig } from "../../src/config/rate-limit-config.js";
import { TEST_CONFIG_FILE } from "../support/test-config.js";

const { clients } = parseRateLimitConfig(TEST_CONFIG_FILE);
const CONFIGURED_KEYS = Object.keys(TEST_CONFIG_FILE.clients);

describe("InMemoryClientDirectory", () => {
  it("finds each configured client by its key, with its tier", async () => {
    const directory = new InMemoryClientDirectory(clients);

    const globex = await directory.find("globex");
    const acme = await directory.find("acme");

    expect(globex).toEqual(
      expect.objectContaining({
        key: "globex",
        tier: expect.objectContaining({ name: "standard" }) as unknown,
      }),
    );
    expect(acme).toEqual(
      expect.objectContaining({
        key: "acme",
        tier: expect.objectContaining({ name: "premium" }) as unknown,
      }),
    );
  });

  it("finds nothing for names inherited from Object.prototype", async () => {
    const directory = new InMemoryClientDirectory(clients);

    for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      expect(await directory.find(key), key).toBeUndefined();
    }
  });

  it("finds nothing for any key that isn't configured", async () => {
    const directory = new InMemoryClientDirectory(clients);

    await fc.assert(
      fc.asyncProperty(
        fc.string().filter((key) => !CONFIGURED_KEYS.includes(key)),
        async (key) => {
          expect(await directory.find(key)).toBeUndefined();
        },
      ),
    );
  });
});
