import type { Brand } from "../shared/brand.js";
import type { LimitName } from "../rate-limit/limit-names.js";
import {
  describeValue,
  requireNonEmptyString,
  requireObject,
  requirePositiveInt,
  type PositiveInt,
} from "./config-validators.js";

export type ClientKey = Brand<string, "ClientKey">;
export type OrgId = Brand<string, "OrgId">;
export type TierName = Brand<string, "TierName">;

/** One max per limit name. A mapped type, so adding a LimitName forces every tier to define it. */
export type TierLimits = Readonly<Record<LimitName, PositiveInt>>;

export interface TierPolicy {
  readonly name: TierName;
  readonly limits: TierLimits;
}

/** A client with its tier already resolved, so nothing downstream does a lookup that might miss. */
export interface ClientRecord {
  readonly key: ClientKey;
  readonly org: OrgId;
  readonly tier: TierPolicy;
}

/** Validated, joined config. Produced only by parseRateLimitConfig. */
export interface RateLimitConfig {
  readonly windowSeconds: PositiveInt;
  readonly tiers: ReadonlyMap<TierName, TierPolicy>;
  readonly clients: ReadonlyMap<ClientKey, ClientRecord>;
}

/** The JSON file's shape, used by test fixtures. The parser accepts `unknown`, never this. */
export interface RateLimitConfigFile {
  readonly windowSeconds: number;
  readonly tiers: Readonly<Record<string, Readonly<Record<LimitName, number>>>>;
  readonly clients: Readonly<Record<string, { readonly org: string; readonly tier: string }>>;
}

/**
 * Validates the rate-limit config file (spec 001, "Config file") and joins each client to its tier.
 * Throws on the first invalid field, naming the field, the bad value and what was expected.
 * The `as` brands below are the proven boundary where ids are created (design 001, §3).
 *
 * @example
 * const config = parseRateLimitConfig(JSON.parse(readFileSync("config/rate-limits.json", "utf8")));
 */
export function parseRateLimitConfig(input: unknown): RateLimitConfig {
  requireObject(input, "config");
  const windowSeconds = requirePositiveInt(input.windowSeconds, "windowSeconds");
  const tiers = parseTiers(input.tiers);
  const clients = parseClients(input.clients, tiers);
  return Object.freeze({ windowSeconds, tiers, clients });
}

// Maps, not objects, so a key such as "constructor" can't match an inherited Object.prototype property.
function parseTiers(value: unknown): ReadonlyMap<TierName, TierPolicy> {
  requireObject(value, "tiers");
  const entries = Object.entries(value);
  if (entries.length === 0) {
    throw new Error(`tiers must define at least one tier, got ${describeValue(value)}`);
  }
  return new Map(entries.map(([name, limits]) => [name as TierName, parseTier(name, limits)]));
}

function parseTier(name: string, value: unknown): TierPolicy {
  const path = `tiers.${name}`;
  requireObject(value, path);
  const limits: TierLimits = Object.freeze({
    all: requirePositiveInt(value.all, `${path}.all`),
    write: requirePositiveInt(value.write, `${path}.write`),
  });
  return Object.freeze({ name: name as TierName, limits });
}

function parseClients(
  value: unknown,
  tiers: ReadonlyMap<TierName, TierPolicy>,
): ReadonlyMap<ClientKey, ClientRecord> {
  requireObject(value, "clients");
  return new Map(
    Object.entries(value).map(([key, client]) => [
      key as ClientKey,
      parseClient(key, client, tiers),
    ]),
  );
}

function parseClient(
  key: string,
  value: unknown,
  tiers: ReadonlyMap<TierName, TierPolicy>,
): ClientRecord {
  const path = `clients.${key}`;
  requireObject(value, path);
  const org = requireNonEmptyString(value.org, `${path}.org`) as OrgId;
  const tier = findTier(value.tier, `${path}.tier`, tiers);
  return Object.freeze({ key: key as ClientKey, org, tier });
}

function findTier(
  value: unknown,
  path: string,
  tiers: ReadonlyMap<TierName, TierPolicy>,
): TierPolicy {
  const tier = [...tiers.values()].find((candidate) => candidate.name === value);
  if (tier === undefined) {
    const names = [...tiers.keys()].map((name) => JSON.stringify(name)).join(", ");
    throw new Error(`${path} must be one of ${names}, got ${describeValue(value)}`);
  }
  return tier;
}
