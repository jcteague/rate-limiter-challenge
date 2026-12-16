import type { Brand } from "../shared/brand.js";

export type PositiveInt = Brand<number, "PositiveInt">;

/**
 * Renders a config value for an error message, the way it would appear in the JSON file.
 * Objects JSON.parse can't produce (a Map, a class instance) are named by type instead,
 * because their JSON form (`{}`) would hide what was actually passed.
 *
 * @example
 * describeValue("gold"); // '"gold"'
 * describeValue(undefined); // "undefined"
 * describeValue(new Map()); // "a Map"
 */
export function describeValue(value: unknown): string {
  if (value === undefined) {
    return "undefined";
  }
  if (isNonPlainObject(value)) {
    return `a ${typeName(value)}`;
  }
  return JSON.stringify(value);
}

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonPlainObject(value: unknown): value is object {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value) && !isPlainObject(value)
  );
}

function typeName(value: object): string {
  const proto: unknown = Object.getPrototypeOf(value);
  const hasConstructor = typeof proto === "object" && proto !== null && "constructor" in proto;
  return hasConstructor && typeof proto.constructor === "function"
    ? proto.constructor.name
    : "non-plain object";
}

/**
 * Asserts that a config value is a plain object, the kind JSON.parse produces: not null, an array,
 * a Map or a class instance. An already-parsed RateLimitConfig fails here, naming its Map field.
 *
 * @example
 * requireObject(input, "config"); // throws `config must be an object, got null` for null
 */
export function requireObject(
  value: unknown,
  path: string,
): asserts value is Readonly<Record<string, unknown>> {
  if (!isPlainObject(value)) {
    throw new Error(`${path} must be an object, got ${describeValue(value)}`);
  }
}

/**
 * Returns the value as a PositiveInt, or throws naming the path and the bad value.
 *
 * @example
 * requirePositiveInt(60, "windowSeconds"); // 60
 * requirePositiveInt(0, "windowSeconds"); // throws `windowSeconds must be a positive integer, got 0`
 */
export function requirePositiveInt(value: unknown, path: string): PositiveInt {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new Error(`${path} must be a positive integer, got ${describeValue(value)}`);
  }
  // The checks above are the proof: this is the one place a PositiveInt is created.
  return value as PositiveInt;
}

/**
 * Returns the value if it is a non-empty string, or throws naming the path and the bad value.
 *
 * @example
 * requireNonEmptyString("acme", "clients.acme.org"); // "acme"
 */
export function requireNonEmptyString(value: unknown, path: string): string {
  if (typeof value !== "string" || value === "") {
    throw new Error(`${path} must be a non-empty string, got ${describeValue(value)}`);
  }
  return value;
}
