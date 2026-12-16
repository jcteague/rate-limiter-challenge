import fc from "fast-check";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  classifyMethod,
  limitsFor,
  type LimitsFor,
  type RequestClass,
} from "../../src/rate-limit/limit-names.js";

const WRITES = ["POST", "PUT", "PATCH", "DELETE"];

describe("classifyMethod", () => {
  it.each(WRITES)("classifies %s as a write", (method) => {
    expect(classifyMethod(method)).toBe("write");
  });

  it.each(["GET", "HEAD", "OPTIONS", "TRACE", "CONNECT"])("classifies %s as a read", (method) => {
    expect(classifyMethod(method)).toBe("read");
  });

  it("classifies every method other than the four writes as a read", () => {
    fc.assert(
      fc.property(
        fc.string().filter((method) => !WRITES.includes(method)),
        (method) => classifyMethod(method) === "read",
      ),
    );
  });
});

describe("limitsFor", () => {
  it("counts a read toward the all limit only", () => {
    expect(limitsFor("read")).toEqual(["all"]);
  });

  it("counts a write toward both the all and write limits", () => {
    expect(limitsFor("write")).toEqual(["all", "write"]);
  });

  it("types the limits of each class exactly", () => {
    expectTypeOf<LimitsFor<"read">>().toEqualTypeOf<readonly ["all"]>();
    expectTypeOf<LimitsFor<"write">>().toEqualTypeOf<readonly ["all", "write"]>();
    expectTypeOf<RequestClass>().toEqualTypeOf<"read" | "write">();
  });
});
