/** The limits every tier defines. A write counts toward both; a read only toward "all" (spec 001, decision 5). */
export const LIMIT_NAMES = ["all", "write"] as const;

export type LimitName = (typeof LIMIT_NAMES)[number];

const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"] as const;

export type RequestClass = "read" | "write";

/** Which limits a request class counts against, as a type: writes count toward both (spec 001, decision 5). */
export type LimitsFor<Class extends RequestClass> = Class extends "write"
  ? readonly ["all", "write"]
  : readonly ["all"];

const LIMITS_BY_CLASS: { readonly [Class in RequestClass]: LimitsFor<Class> } = {
  read: ["all"],
  write: ["all", "write"],
};

/**
 * Classifies an HTTP method by the spec's rule: POST, PUT, PATCH and DELETE are writes, every
 * other method is a read (spec 001, decision 6).
 *
 * @example
 * classifyMethod("PATCH"); // "write"
 */
export function classifyMethod(method: string): RequestClass {
  return WRITE_METHODS.some((writeMethod) => writeMethod === method) ? "write" : "read";
}

/**
 * The limits a request of this class counts against. Never empty, so callers never handle
 * "no limits apply".
 *
 * @example
 * limitsFor("write"); // ["all", "write"]
 */
export function limitsFor(requestClass: RequestClass): readonly [LimitName, ...LimitName[]] {
  return LIMITS_BY_CLASS[requestClass];
}
