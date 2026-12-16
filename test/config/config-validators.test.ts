import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  describeValue,
  requireNonEmptyString,
  requireObject,
  requirePositiveInt,
} from "../../src/config/config-validators.js";
import { jsonText } from "../support/json-text.js";

const notAPositiveInt = fc.oneof(
  fc.integer({ max: 0 }),
  fc.double({ noInteger: true, noNaN: true, noDefaultInfinity: true }),
  fc.string(),
  fc.boolean(),
  fc.constant(null),
  fc.constant(undefined),
);

const notAString = fc.oneof(fc.integer(), fc.boolean(), fc.constant(null), fc.constant(undefined));

/** A class instance: an object, but not one JSON.parse could produce. */
class ConfigShapedClass {
  readonly windowSeconds = 60;
}

const notAnObject = fc.oneof(
  fc.constant(null),
  fc.constant(undefined),
  fc.integer(),
  fc.string(),
  fc.boolean(),
  fc.array(fc.integer()),
);

describe("describeValue", () => {
  it.each([
    [undefined, "undefined"],
    [null, "null"],
    [0, "0"],
    [-5, "-5"],
    [1.5, "1.5"],
    ["", '""'],
    ["gold", '"gold"'],
    [{}, "{}"],
  ])("describes %j as %s", (value, expected) => {
    expect(describeValue(value)).toBe(expected);
  });

  it.each([
    [new Map(), "a Map"],
    [new Set(), "a Set"],
    [new Date(0), "a Date"],
    [new ConfigShapedClass(), "a ConfigShapedClass"],
  ])("names the type of a non-plain object: %s", (value, expected) => {
    expect(describeValue(value)).toBe(expected);
  });

  it.each([
    ["has no constructor", Object.create(Object.create(null) as object) as object],
    ["has a constructor that isn't a function", Object.create({ constructor: 5 }) as object],
  ])("describes an object whose prototype %s as a non-plain object", (_case, value) => {
    expect(describeValue(value)).toBe("a non-plain object");
  });

  it("describes a null-prototype object as JSON", () => {
    expect(describeValue(Object.assign(Object.create(null) as object, { a: 1 }))).toBe('{"a":1}');
  });

  it("returns a string for any value", () => {
    fc.assert(
      fc.property(fc.anything(), (value) => {
        expect(typeof describeValue(value)).toBe("string");
      }),
    );
  });
});

describe("requirePositiveInt", () => {
  it("returns any positive integer unchanged", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1 }), (value) => {
        expect(requirePositiveInt(value, "limit")).toBe(value);
      }),
    );
  });

  it("rejects any value that is not a positive integer, naming the path and the value", () => {
    fc.assert(
      fc.property(notAPositiveInt, (value) => {
        expect(() => requirePositiveInt(value, "tiers.standard.all")).toThrow(
          new Error(`tiers.standard.all must be a positive integer, got ${jsonText(value)}`),
        );
      }),
    );
  });
});

describe("requireNonEmptyString", () => {
  it("returns any non-empty string unchanged", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (value) => {
        expect(requireNonEmptyString(value, "org")).toBe(value);
      }),
    );
  });

  it("rejects the empty string and any non-string, naming the path and the value", () => {
    fc.assert(
      fc.property(fc.oneof(fc.constant(""), notAString), (value) => {
        expect(() => requireNonEmptyString(value, "clients.acme.org")).toThrow(
          new Error(`clients.acme.org must be a non-empty string, got ${jsonText(value)}`),
        );
      }),
    );
  });
});

describe("requireObject", () => {
  it("accepts any plain object", () => {
    fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.jsonValue()), (value) => {
        expect(() => {
          requireObject(value, "tiers");
        }).not.toThrow();
      }),
    );
  });

  it.each([
    [new Map([["standard", { all: 1, write: 1 }]]), "a Map"],
    [new Set(), "a Set"],
    [new Date(0), "a Date"],
    [new ConfigShapedClass(), "a ConfigShapedClass"],
  ])("rejects a non-plain object (%s), naming its type", (value, described) => {
    expect(() => {
      requireObject(value, "tiers");
    }).toThrow(new Error(`tiers must be an object, got ${described}`));
  });

  it("rejects null, arrays and primitives, naming the path and the value", () => {
    fc.assert(
      fc.property(notAnObject, (value) => {
        expect(() => {
          requireObject(value, "config");
        }).toThrow(new Error(`config must be an object, got ${jsonText(value)}`));
      }),
    );
  });
});
