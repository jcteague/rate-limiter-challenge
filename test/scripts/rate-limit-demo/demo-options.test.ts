import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseDemoOptions } from "../../../scripts/rate-limit-demo/demo-options.js";

describe("parseDemoOptions", () => {
  it("defaults to 25 sequential GETs as globex against localhost:3000", () => {
    expect(parseDemoOptions([])).toEqual({
      url: "http://localhost:3000",
      clientKey: "globex",
      method: "GET",
      count: 25,
      parallel: false,
    });
  });

  it("reads every flag", () => {
    const argv = ["--url", "http://127.0.0.1:4000", "--client", "acme", "--method", "patch"];
    const options = parseDemoOptions([...argv, "--count", "3", "--parallel"]);

    expect(options).toEqual({
      url: "http://127.0.0.1:4000",
      clientKey: "acme",
      method: "PATCH",
      count: 3,
      parallel: true,
    });
  });

  it("rejects a method the API doesn't classify, naming it and the choices", () => {
    expect(() => parseDemoOptions(["--method", "TRACE"])).toThrow(
      new Error('method must be one of GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE, got "TRACE"'),
    );
  });

  it("rejects a URL that doesn't parse, naming it", () => {
    expect(() => parseDemoOptions(["--url", "localhost"])).toThrow(
      new Error('url must be an absolute http(s) URL, got "localhost"'),
    );
  });

  it("accepts an https URL", () => {
    expect(parseDemoOptions(["--url", "https://api.example.com"]).url).toBe(
      "https://api.example.com",
    );
  });

  it("rejects a URL that parses but isn't http or https, naming it", () => {
    for (const url of ["ftp://example.com", "localhost:3000"]) {
      expect(() => parseDemoOptions(["--url", url]), url).toThrow(
        new Error(`url must be an absolute http(s) URL, got ${JSON.stringify(url)}`),
      );
    }
  });

  it("rejects an unknown flag", () => {
    expect(() => parseDemoOptions(["--clients", "acme"])).toThrow(/--clients/);
  });

  it("accepts any positive integer count", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000 }), (count) => {
        expect(parseDemoOptions(["--count", String(count)]).count).toBe(count);
      }),
    );
  });

  it("rejects any count that isn't a positive integer, naming the value", () => {
    const badCounts = fc.oneof(
      fc.integer({ max: 0 }).map(String),
      fc.double({ min: 0.01, max: 100, noInteger: true, noNaN: true }).map(String),
      fc.constantFrom("", "abc", "1e", "two"),
    );
    fc.assert(
      fc.property(badCounts, (count) => {
        // --count=<value>, because parseArgs reads a separate "-1" as a flag, not a value.
        expect(() => parseDemoOptions([`--count=${count}`])).toThrow(
          new Error(`count must be a positive integer, got ${JSON.stringify(count)}`),
        );
      }),
    );
  });
});
