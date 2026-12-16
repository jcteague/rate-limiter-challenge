import type { Brand } from "../shared/brand.js";

export type PositiveInt = Brand<number, "PositiveInt">;

/**
 * Renders a config value for an error message, the way it would appear in the JSON file.
 *
 * @example
 * describeValue("gold"); // '"gold"'
 * describeValue(undefined); // "undefined"
 */
export function describeValue(value: unknown): string {
  return value === undefined ? "undefined" : JSON.stringify(value);
}

/**
 * Asserts that a config value is a plain object (not null, not an array).
 *
 * @example
 * requireObject(input, "config"); // throws `config must be an object, got null` for null
 */
export function requireObject(
  value: unknown,
  path: string,
): asserts value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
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
